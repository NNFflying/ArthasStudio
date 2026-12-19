import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Plug,
  RefreshCw,
  Send,
  Settings,
  Square,
  SquareTerminal,
  Trash2
} from 'lucide-react';
import {
  arthasExec,
  asyncExec,
  baseUrlLabel,
  closeSession,
  errorMessage,
  initSession,
  interruptJob,
  pullResults,
  type ArthasEvent
} from '../lib/arthas';
import {
  formatCapacity,
  formatGcName,
  formatMiB,
  formatMiBValue,
  formatMsNumber,
  formatNanos,
  formatPercent,
  formatUptime,
  threadStateMeta
} from '../lib/format';
import type { PageId } from '../navigation';
import { useConnection } from '../state/ConnectionContext';
import { useJvmPicker } from '../state/JvmPickerContext';
import { parseDashboardEvent } from '../state/LiveContext';

interface ConsolePageProps {
  active: boolean;
  onNavigate: (page: PageId) => void;
  onOpenConnection: () => void;
}

type BlockStatus = 'running' | 'ok' | 'error' | 'stopped' | 'timeout';
type BlockMode = 'exec' | 'stream';

interface TerminalBlock {
  id: number;
  command: string;
  startedAt: number;
  endedAt?: number;
  status: BlockStatus;
  mode: BlockMode;
  events: ArthasEvent[];
  raw: unknown;
  errorText?: string;
  eventCount: number;
  sessionId?: string;
  jobId?: number;
  stopping?: boolean;
}

interface ActiveStream {
  blockId: number;
  baseUrl: string;
  abort: boolean;
  stopping: boolean;
  sessionId: string | null;
  consumerId: string | null;
  jobId: number | null;
}

const QUICK_COMMANDS = ['version', 'jvm', 'memory', 'thread -n 5', 'dashboard -n 1 -i 500', 'help'];
const WATCH_SAMPLE = "watch com.acme.demo.OrderService createOrder '{params, returnObj, throwExp}' -x 2 -n 3";
const TRACE_SAMPLE = 'trace -n 3 com.acme.demo.OrderService createOrder';
const STREAM_PULL_TIMEOUT_MS = 3000;
const NOISE_TYPES = new Set(['status', 'input_status', 'welcome', 'command']);

const STATUS_META: Record<BlockStatus, { label: string; cls: string }> = {
  running: { label: '运行中', cls: 'is-running' },
  ok: { label: '完成', cls: 'is-ok' },
  error: { label: '失败', cls: 'is-error' },
  stopped: { label: '已停止', cls: 'is-stopped' },
  timeout: { label: '超时', cls: 'is-timeout' }
};

function isStreamingCommand(command: string): boolean {
  const trimmed = command.trim();
  const base = (trimmed.split(/\s+/)[0] ?? '').replace(/^#/, '');
  if (['watch', 'trace', 'stack', 'monitor'].includes(base)) return true;
  if (base === 'tt') {
    return /(^|\s)-t(\s|$)/.test(trimmed) || /(^|\s)--record(\s|$)/.test(trimmed);
  }
  if (base === 'dashboard') {
    return !/(^|\s)-n(\s|$)/.test(trimmed) && !/(^|\s)--number-of-executions(\s|$)/.test(trimmed);
  }
  return false;
}

function isVisibleEvent(event: ArthasEvent): boolean {
  if (!event || typeof event.type !== 'string' || NOISE_TYPES.has(event.type)) return false;
  if (event.type === 'message' && typeof event.message === 'string' && event.message.trim().toLowerCase().startsWith('welcome to arthas')) {
    return false;
  }
  return true;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function shortClassName(name: string | null): string {
  if (!name) return '?';
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function formatStackFrame(frame: Record<string, unknown>): string {
  const className = str(frame.className) ?? '?';
  const methodName = str(frame.methodName) ?? '?';
  const fileName = str(frame.fileName);
  const lineNumber = num(frame.lineNumber);
  const location = fileName
    ? fileName + (lineNumber != null && lineNumber >= 0 ? ':' + lineNumber : '')
    : 'Unknown Source';
  return 'at ' + className + '.' + methodName + '(' + location + ')';
}

function watchCostText(accessPoint: string | null, cost: number): string {
  // Arthas 4.3.6 normally reports watch cost in milliseconds, but we observed AtExceptionExit
  // occasionally returning a nanosecond-scale value (e.g. 25948871.9193 = 25.95 ms).
  if (accessPoint === 'AtExceptionExit' && cost > 1000000) return formatNanos(cost);
  return formatMsNumber(cost);
}

function numberLines(source: string): string {
  return source
    .split('\n')
    .map((line, index) => String(index + 1).padStart(4, ' ') + '  ' + line)
    .join('\n');
}

function compactJson(value: unknown, max = 180): string {
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (!text) return '';
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function formatJvmValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? item : compactJson(item, 120))).join('\n');
  if (value == null) return '—';
  if (typeof value === 'object') return compactJson(value, 300);
  return String(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function TraceNodeView({ event }: { event: ArthasEvent }) {
  const wrapper = event.root as Record<string, unknown> | undefined;
  if (!wrapper || typeof wrapper !== 'object') return <GenericEvent event={event} />;
  // Arthas 4.3.6 may wrap the method node in a thread-level root ({ children, threadName, ... }).
  const firstChild =
    Array.isArray(wrapper.children) && wrapper.children[0] && typeof wrapper.children[0] === 'object'
      ? (wrapper.children[0] as Record<string, unknown>)
      : null;
  const root = str(wrapper.className) || str(wrapper.methodName) ? wrapper : (firstChild ?? wrapper);
  interface Row { node: Record<string, unknown>; depth: number }
  const rows: Row[] = [];
  const walk = (node: Record<string, unknown>, depth: number) => {
    if (rows.length >= 120) return;
    if (str(node.methodName) || str(node.className)) rows.push({ node, depth });
    const children = Array.isArray(node.children) ? (node.children as Record<string, unknown>[]) : [];
    const childDepth = rows.length > 0 && rows[rows.length - 1].node === node ? depth + 1 : depth;
    for (const child of children) {
      if (rows.length >= 120) break;
      walk(child, childDepth);
    }
  };
  walk(root, 0);
  const rootCost = num(root.cost) ?? num(root.totalCost) ?? 0;
  const denom = rootCost > 0 ? rootCost : 1;
  const rootClass = str(root.className) ?? str(event.className);
  const rootMethod = str(root.methodName) ?? str(event.methodName);
  const threadName = str(event.threadName) ?? str(wrapper.threadName);
  const timestamp = str(event.timestamp) ?? str(wrapper.timestamp);
  return (
    <div className="term-event">
      <div className="term-event-head">
        <span className="term-type-chip">trace</span>
        <code className="term-event-title">{shortClassName(rootClass)}.{rootMethod ?? '?'}()</code>
        {threadName ? <span className="term-tag">线程 {threadName}</span> : null}
        <span className="term-cost mono">{formatNanos(rootCost)}</span>
        {event.nodeCount != null ? <span className="term-tag">{String(event.nodeCount)} 节点</span> : null}
        {timestamp ? <span className="term-ts mono">{timestamp}</span> : null}
      </div>
      <div className="trace-tree">
        {rows.map((row, index) => {
          const node = row.node;
          const cost = num(node.cost) ?? num(node.totalCost) ?? 0;
          const pct = Math.max(0, Math.min(100, (cost / denom) * 100));
          const className = str(node.className);
          const methodName = str(node.methodName) ?? '?';
          const lineNumber = num(node.lineNumber);
          const fullName = shortClassName(className) + '.' + methodName + '()';
          const selfMs = num(node.cost);
          const title = (className ?? '') + '.' + methodName + (lineNumber && lineNumber > 0 ? ':' + lineNumber : '') + (selfMs != null ? ' · cost ' + formatNanos(selfMs) : '');
          return (
            <div className="trace-row" key={index} style={{ paddingLeft: 8 + row.depth * 15 }}>
              <span className="trace-name mono" title={title}>
                {row.depth > 0 ? '└ ' : ''}{fullName}{lineNumber && lineNumber > 0 ? ':' + lineNumber : ''}
              </span>
              <span className="trace-bar"><i style={{ width: (pct > 0 ? Math.max(1.5, pct) : 0).toFixed(1) + '%' }} /></span>
              <span className="trace-cost mono">{formatNanos(cost)}</span>
              <span className="trace-pct mono">{pct.toFixed(1)}%</span>
            </div>
          );
        })}
        {rows.length >= 120 ? <div className="term-note">调用树节点较多，仅展示前 120 个节点；完整数据见下方原始事件。</div> : null}
      </div>
    </div>
  );
}

function KeyValueMap({ event, data }: { event: ArthasEvent; data: Record<string, unknown> }) {
  const entries = Object.entries(data);
  return (
    <div className="term-event">
      <div className="term-event-head">
        <span className="term-type-chip">{event.type}</span>
        <span className="term-tag">{entries.length} 项</span>
        <span className="term-tag">键值</span>
      </div>
      <div className="term-kv-scroll">
        <table className="term-table">
          <tbody>
            {entries.map(([key, value]) => (
              <tr key={key}>
                <td className="term-kv-key mono">{key}</td>
                <td className="term-kv-val mono">{typeof value === 'string' ? value : compactJson(value, 400)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GenericEvent({ event }: { event: ArthasEvent }) {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (key !== 'type' && key !== 'jobId') payload[key] = value;
  }
  return (
    <div className="term-event">
      <div className="term-event-head"><span className="term-type-chip">{event.type}</span></div>
      <pre className="term-pre is-compact">{JSON.stringify(payload, null, 2)}</pre>
    </div>
  );
}

function TerminalEventView({ event, onNavigate }: { event: ArthasEvent; onNavigate: (page: PageId) => void }) {
  const type = event.type;

  if (type === 'version') {
    return (
      <div className="term-line">
        <span className="term-type-chip">version</span>
        <span>Arthas <b className="mono">{String(event.version ?? '—')}</b></span>
      </div>
    );
  }

  if (type === 'message') {
    const text = typeof event.message === 'string' ? event.message : JSON.stringify(event);
    return <div className="term-message">{text}</div>;
  }

  if (type === 'enhancer') {
    const success = typeof event.success === 'boolean' ? event.success : null;
    return (
      <div className="term-line">
        <span className="term-type-chip">enhancer</span>
        <span>{success === false ? '字节码增强失败' : success === true ? '字节码增强已生效' : '字节码增强事件'}</span>
        {event.effect && typeof event.effect === 'object' ? (
          <code className="term-inline-json">{compactJson(event.effect, 160)}</code>
        ) : null}
      </div>
    );
  }

  if (type === 'watch') {
    const className = str(event.className);
    const methodName = str(event.methodName);
    const accessPoint = str(event.accessPoint);
    const cost = num(event.cost);
    const timestamp = str(event.ts);
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">watch</span>
          <code className="term-event-title">{className}.{methodName}</code>
          {accessPoint ? <span className="term-tag">{accessPoint}</span> : null}
          {cost != null ? <span className="term-cost mono" title={'cost = ' + cost + ' · ' + (accessPoint ?? '')}>{watchCostText(accessPoint, cost)}</span> : null}
          {timestamp ? <span className="term-ts mono">{timestamp}</span> : null}
        </div>
        {typeof event.value === 'string' ? <pre className="term-pre">{event.value}</pre> : <GenericEvent event={event} />}
      </div>
    );
  }

  if (type === 'trace') {
    return <TraceNodeView event={event} />;
  }

  if (type === 'stack') {
    const frames = Array.isArray(event.stackTrace) ? (event.stackTrace as Record<string, unknown>[]) : [];
    const cost = num(event.cost);
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">stack</span>
          <code className="term-event-title">{str(event.threadName) ?? '(unnamed)'}</code>
          {event.daemon ? <span className="term-tag">daemon</span> : null}
          {event.priority != null ? <span className="term-tag">prio {String(event.priority)}</span> : null}
          {cost != null && cost > 0 ? <span className="term-cost mono">{formatNanos(cost)}</span> : null}
          {str(event.ts) ? <span className="term-ts mono">{str(event.ts)}</span> : null}
        </div>
        {frames.length > 0 ? (
          <pre className="term-pre is-stack">
            {frames.map((frame) => formatStackFrame(frame)).join('\n')}
          </pre>
        ) : <div className="term-note">该 stack 事件未包含调用帧。</div>}
      </div>
    );
  }

  if (type === 'monitor') {
    const list = Array.isArray(event.monitorDataList) ? (event.monitorDataList as Record<string, unknown>[]) : [];
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">monitor</span>
          <span className="term-tag">{list.length} 个方法</span>
        </div>
        {list.length > 0 ? (
          <div className="term-table-wrap">
            <table className="term-table">
              <thead>
                <tr>
                  <th>方法</th>
                  <th className="num">成功率</th>
                  <th className="num">成功</th>
                  <th className="num">失败</th>
                  <th className="num">平均耗时</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 40).map((row, index) => {
                  const total = num(row.total) ?? 0;
                  const success = num(row.success) ?? 0;
                  const failed = num(row.failed) ?? 0;
                  const cost = num(row.cost);
                  return (
                    <tr key={index}>
                      <td><code>{str(row.className)}.{str(row.methodName)}</code></td>
                      <td className="num mono">{total > 0 ? formatPercent(success, total) : '—'}</td>
                      <td className="num mono">{success}</td>
                      <td className="num mono">{failed}</td>
                      <td className="num mono">{cost != null ? formatMsNumber(cost) : '—'}</td>
                      <td className="mono term-ts">{str(row.timestamp) ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    );
  }

  if (type === 'tt') {
    const list = Array.isArray(event.timeFragmentList) ? (event.timeFragmentList as Record<string, unknown>[]) : [];
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">tt</span>
          <span className="term-tag">{list.length} 条记录</span>
          {event.first ? <span className="term-tag">首条</span> : null}
        </div>
        {list.slice(0, 12).map((item, index) => {
          const cost = num(item.cost);
          const throwExp = item.throwExp != null && String(item.throwExp) !== 'null' ? String(item.throwExp) : null;
          return (
            <div className="tt-item" key={index}>
              <div className="tt-head">
                <span className="term-tag">#{String(item.index ?? '—')}</span>
                <code className="term-event-title">{str(item.className)}.{str(item.methodName)}</code>
                {cost != null ? <span className="term-cost mono">{formatMsNumber(cost)}</span> : null}
                {str(item.timestamp) ? <span className="term-ts mono">{str(item.timestamp)}</span> : null}
              </div>
              <div className="tt-grid">
                {item.params != null ? (
                  <div>
                    <span className="term-k">params</span>
                    <pre className="term-pre is-compact">{typeof item.params === 'string' ? item.params : JSON.stringify(item.params, null, 2)}</pre>
                  </div>
                ) : null}
                {item.returnObj != null ? (
                  <div>
                    <span className="term-k">returnObj</span>
                    <pre className="term-pre is-compact">{typeof item.returnObj === 'string' ? item.returnObj : JSON.stringify(item.returnObj, null, 2)}</pre>
                  </div>
                ) : null}
                {throwExp ? (
                  <div>
                    <span className="term-k">throwExp</span>
                    <pre className="term-pre is-compact">{throwExp}</pre>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
        {list.length > 12 ? <div className="term-note">仅展示前 12 条记录；完整列表见原始事件。</div> : null}
      </div>
    );
  }

  if (type === 'dashboard') {
    const sample = parseDashboardEvent(event, Date.now(), 0);
    if (!sample) return <GenericEvent event={event} />;
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">dashboard</span>
          <span className="term-tag">堆 {formatMiB(sample.heapUsed)} / {formatCapacity(sample.heapMax ?? sample.heapCommitted)}</span>
          <span className="term-tag">线程 {sample.threadCount}</span>
          <span className="term-tag">GC {sample.gcCountTotal} 次 / {sample.gcTimeTotal} ms</span>
          <button type="button" className="term-link-btn" onClick={() => onNavigate('live')}>在实时监控中查看 →</button>
        </div>
        <div className="term-note">
          已解析 dashboard 实时快照：堆 {formatMiB(sample.heapUsed)} · 非堆 {formatMiB(sample.nonheapUsed)} · 活跃线程 {sample.threadCount}（RUNNABLE {sample.runnableCount}）· 运行时长 {formatUptime(sample.runtime.uptime)}。
        </div>
      </div>
    );
  }

  if (type === 'memory') {
    const mem = event.memoryInfo as Record<string, unknown> | undefined;
    const heapArr = Array.isArray(mem?.heap) ? (mem!.heap as Record<string, unknown>[]) : [];
    const nonArr = Array.isArray(mem?.nonheap) ? (mem!.nonheap as Record<string, unknown>[]) : [];
    const heap = heapArr.find((pool) => pool.name === 'heap') ?? heapArr[0];
    const non = nonArr.find((pool) => pool.name === 'nonheap') ?? nonArr[0];
    if (!heap && !non) return <GenericEvent event={event} />;
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">memory</span>
          <span className="term-tag">memoryInfo</span>
        </div>
        <div className="term-memory-grid">
          {heap ? <MemorySummaryCard label="Heap" pool={heap} /> : null}
          {non ? <MemorySummaryCard label="Non-Heap" pool={non} /> : null}
        </div>
      </div>
    );
  }

  if (type === 'jvm') {
    const jvmInfo = event.jvmInfo as Record<string, unknown> | undefined;
    if (!jvmInfo || typeof jvmInfo !== 'object') return <GenericEvent event={event} />;
    const groups = Object.entries(jvmInfo);
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">jvm</span>
          <span className="term-tag">{groups.length} 个分组</span>
        </div>
        <div className="term-jvm-groups">
          {groups.map(([group, raw]) => {
            const items = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
            return (
              <div className="term-jvm-group" key={group}>
                <div className="term-k">{group}</div>
                <dl className="term-kv">
                  {items.map((item, index) => (
                    <div key={index}>
                      <dt>{String(item.name ?? '')}</dt>
                      <dd className="mono">{formatJvmValue(item.value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (type === 'thread') {
    const rawList = Array.isArray(event.busyThreads)
      ? (event.busyThreads as Record<string, unknown>[])
      : Array.isArray(event.threads)
        ? (event.threads as Record<string, unknown>[])
        : [];
    if (rawList.length === 0) return <GenericEvent event={event} />;
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">thread</span>
          <span className="term-tag">{rawList.length} 个线程</span>
        </div>
        <div className="term-thread-list">
          {rawList.slice(0, 20).map((thread, index) => {
            const state = str(thread.state) ?? 'UNKNOWN';
            const meta = threadStateMeta(state);
            const frames = Array.isArray(thread.stackTrace) ? (thread.stackTrace as Record<string, unknown>[]) : [];
            const cpu = num(thread.cpu);
            const time = num(thread.time);
            return (
              <div className="term-thread-item" key={index}>
                <div className="term-thread-head">
                  <code className="term-event-title">{str(thread.name) ?? '(unnamed)'}</code>
                  <span className={'state-pill ' + meta.cls} title={state}>{meta.label}</span>
                  {cpu != null ? <span className="term-cost mono">CPU {cpu.toFixed(1)}%</span> : null}
                  {time != null ? <span className="term-tag">累计 {formatMsNumber(time)}</span> : null}
                  {thread.daemon ? <span className="term-tag">daemon</span> : null}
                  {thread.id != null ? <span className="term-tag">#{String(thread.id)}</span> : null}
                </div>
                {frames.length > 0 ? (
                  <pre className="term-pre is-compact">
                    {frames.slice(0, 6).map((frame) => formatStackFrame(frame)).join('\n')}
                    {frames.length > 6 ? '\n… 还有 ' + (frames.length - 6) + ' 帧' : ''}
                  </pre>
                ) : null}
              </div>
            );
          })}
        </div>
        {rawList.length > 20 ? <div className="term-note">仅展示前 20 个线程，完整数据见原始事件。</div> : null}
      </div>
    );
  }

  if (type === 'sysprop' || type === 'sysenv') {
    const map = type === 'sysprop' ? event.props : event.env;
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      return <KeyValueMap event={event} data={map as Record<string, unknown>} />;
    }
    return <GenericEvent event={event} />;
  }

  if (type === 'options' || type === 'vmoption') {
    const list = Array.isArray(event.options)
      ? (event.options as Record<string, unknown>[])
      : Array.isArray(event.vmOptions)
        ? (event.vmOptions as Record<string, unknown>[])
        : null;
    if (list) {
      return (
        <div className="term-event">
          <div className="term-event-head">
            <span className="term-type-chip">{type}</span>
            <span className="term-tag">{list.length} 项</span>
          </div>
          <div className="term-kv-scroll">
            <table className="term-table">
              <thead>
                <tr><th>名称</th><th>值</th><th>说明 / 来源</th></tr>
              </thead>
              <tbody>
                {list.map((item, index) => (
                  <tr key={index}>
                    <td className="mono">{String(item.name ?? '')}</td>
                    <td className="mono">{String(item.value ?? '')}</td>
                    <td className="muted">{String(item.summary ?? item.description ?? item.origin ?? '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    return <GenericEvent event={event} />;
  }

  if (type === 'logger') {
    const map = event.loggerInfoMap as Record<string, unknown> | undefined;
    if (map && typeof map === 'object') {
      const entries = Object.entries(map);
      return (
        <div className="term-event">
          <div className="term-event-head">
            <span className="term-type-chip">logger</span>
            <span className="term-tag">{entries.length} 个 logger</span>
          </div>
          <div className="term-table-wrap">
            <table className="term-table">
              <thead><tr><th>Logger</th><th>Level</th><th>Effective</th><th>Appenders</th></tr></thead>
              <tbody>
                {entries.map(([key, raw]) => {
                  const info = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
                  const appenders = Array.isArray(info.appenders) ? (info.appenders as Record<string, unknown>[]) : [];
                  return (
                    <tr key={key}>
                      <td className="mono">{str(info.name) ?? key}</td>
                      <td className="mono">{String(info.level ?? '—')}</td>
                      <td className="mono">{String(info.effectiveLevel ?? '—')}</td>
                      <td className="mono">{appenders.map((a) => String(a.name ?? '')).join(', ') || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    return <GenericEvent event={event} />;
  }

  if (typeof event.source === 'string' && type === 'jad') {
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">jad</span>
          {str(event.className) ? <code className="term-event-title">{str(event.className)}</code> : null}
          {str(event.classLoaderHash) ? <span className="term-tag">CL {str(event.classLoaderHash)}</span> : null}
          <span className="term-tag">反编译源码</span>
        </div>
        <pre className="term-pre is-code">{numberLines(event.source)}</pre>
      </div>
    );
  }

  if (type === 'sc') {
    const info = event.classInfo && typeof event.classInfo === 'object' ? (event.classInfo as Record<string, unknown>) : null;
    if (info) {
      const fields = Array.isArray(info.fields) ? (info.fields as Record<string, unknown>[]) : [];
      const methods = Array.isArray(info.methods) ? (info.methods as Record<string, unknown>[]) : [];
      return (
        <div className="term-event">
          <div className="term-event-head">
            <span className="term-type-chip">sc</span>
            <code className="term-event-title">{str(info.classInfo) ?? str(info.name) ?? 'class'}</code>
            <span className="term-tag">CL {str(info.classLoaderHash) ?? '—'}</span>
            <span className="term-tag">{fields.length} 字段</span>
            <span className="term-tag">{methods.length} 方法</span>
          </div>
          {str(info.codeSource) ? <div className="term-note mono">{str(info.codeSource)}</div> : null}
          {fields.length > 0 ? (
            <div className="term-kv-scroll">
              <table className="term-table">
                <thead><tr><th>字段</th><th>类型</th><th>修饰符</th></tr></thead>
                <tbody>
                  {fields.slice(0, 24).map((field, index) => (
                    <tr key={index}>
                      <td className="mono">{String(field.name ?? '')}</td>
                      <td className="mono">{String(field.type ?? '')}</td>
                      <td className="muted">{String(field.modifier ?? '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      );
    }
    return <GenericEvent event={event} />;
  }

  if (typeof event.value === 'string' || typeof event.jfrOutput === 'string') {
    const text = typeof event.value === 'string' ? event.value : (event.jfrOutput as string);
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">{type}</span>
          {str(event.fieldName) ? <code className="term-event-title">{str(event.fieldName)}</code> : null}
        </div>
        <pre className="term-pre">{text}</pre>
      </div>
    );
  }

  if (type === 'getstatic' && typeof event.field === 'string') {
    return (
      <div className="term-event">
        <div className="term-event-head">
          <span className="term-type-chip">getstatic</span>
          <code className="term-event-title">{str(event.fieldName) ?? 'field'}</code>
        </div>
        <pre className="term-pre">{event.field}</pre>
      </div>
    );
  }

  return <GenericEvent event={event} />;
}

function MemorySummaryCard({ label, pool }: { label: string; pool: Record<string, unknown> }) {
  const used = num(pool.used) ?? 0;
  const total = num(pool.total) ?? 0;
  const maxRaw = num(pool.max);
  const cap = maxRaw != null && maxRaw > 0 ? maxRaw : total;
  const pct = cap > 0 ? Math.max(0, Math.min(100, (used / cap) * 100)) : 0;
  return (
    <div className="term-memory-card">
      <div className="term-memory-top">
        <span>{label}</span>
        <b className="mono">{formatMiB(used)} / {formatCapacity(maxRaw != null && maxRaw > 0 ? maxRaw : total)}</b>
      </div>
      <div className="pool-bar"><i style={{ width: pct.toFixed(1) + '%' }} /></div>
      <div className="term-memory-sub">已提交 {formatCapacity(total)} · 使用率 {cap > 0 ? formatPercent(used, cap) : '—'}</div>
    </div>
  );
}

function BlockView({
  block,
  copied,
  onStop,
  onCopy,
  onNavigate
}: {
  block: TerminalBlock;
  copied: boolean;
  onStop: (blockId: number) => void;
  onCopy: (block: TerminalBlock) => void;
  onNavigate: (page: PageId) => void;
}) {
  const statusMeta = STATUS_META[block.status];
  const statusLabel = block.stopping ? '停止中' : statusMeta.label;
  const visible = block.events.filter(isVisibleEvent).filter((event) => {
    if (event.type === 'message' && block.errorText && event.message === block.errorText) return false;
    return true;
  });
  const duration = block.endedAt != null ? Math.max(0, block.endedAt - block.startedAt) : null;
  const rawAvailable = block.raw != null && !(Array.isArray(block.raw) && block.raw.length === 0);
  const rawLabel = Array.isArray(block.raw)
    ? '原始事件 · ' + block.raw.length + ' 次拉取'
    : block.mode === 'exec'
      ? '原始事件 · exec 响应'
      : '原始事件 · 会话响应';

  return (
    <article className={'term-block is-' + block.status + (block.stopping ? ' is-stopping' : '')}>
      <div className="term-block-head">
        <span className="term-block-caret mono">&gt;</span>
        <code className="term-block-cmd">{block.command}</code>
        <span className={'term-badge ' + (block.stopping ? 'is-stopping' : statusMeta.cls)}>{statusLabel}</span>
        {block.mode === 'stream' ? <span className="term-tag">流式会话</span> : null}
        {block.jobId != null ? <span className="term-meta mono">job #{block.jobId}</span> : null}
        <span className="term-block-time mono">{duration != null ? (duration < 1000 ? duration + ' ms' : (duration / 1000).toFixed(2) + ' s') : '运行中'}</span>
        <div className="term-block-actions">
          {block.status === 'running' ? (
            <button type="button" className="term-stop" onClick={() => onStop(block.id)} disabled={block.stopping}>
              <Square size={11} />
              {block.stopping ? '停止中…' : '停止'}
            </button>
          ) : null}
          <button type="button" className="term-icon-btn" onClick={() => onCopy(block)} title="复制命令" aria-label="复制命令">
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      </div>

      {block.status === 'running' ? (
        <div className="term-running">
          <RefreshCw size={12} className="spin" />
          {block.mode === 'stream'
            ? '流式会话运行中 · 已接收 ' + block.eventCount + ' 个事件' + (block.stopping ? ' · 正在停止并关闭会话…' : '')
            : '执行中，等待 Arthas 返回…'}
        </div>
      ) : null}

      {block.status === 'stopped' ? (
        <div className="term-stopped-note"><Square size={12} /> 已由用户停止，观测会话已中断并关闭。</div>
      ) : null}

      {block.errorText && block.status !== 'running' ? (
        <div className="term-error" role="alert">
          <AlertTriangle size={13} />
          <span>{block.errorText}</span>
        </div>
      ) : null}

      <div className="term-block-body">
        {block.status === 'running' && visible.length === 0 ? (
          <div className="term-note">{block.mode === 'stream' ? '等待首个事件…' : ''}</div>
        ) : null}
        {block.status !== 'running' && visible.length === 0 && !block.errorText && block.status !== 'stopped' ? (
          <div className="term-note">命令已执行，无内容事件返回。</div>
        ) : null}
        {visible.map((event, index) => (
          <TerminalEventView key={index} event={event} onNavigate={onNavigate} />
        ))}
      </div>

      {rawAvailable ? (
        <details className="term-raw">
          <summary>{rawLabel}</summary>
          <pre>{JSON.stringify(block.raw, null, 2)}</pre>
        </details>
      ) : null}
    </article>
  );
}

export default function ConsolePage({ active, onNavigate, onOpenConnection }: ConsolePageProps) {
  const { connection, openDialog } = useConnection();
  const { openPicker } = useJvmPicker();
  const [blocks, setBlocks] = useState<TerminalBlock[]>([]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [activeStreamInfo, setActiveStreamInfo] = useState<{ blockId: number; command: string } | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const blockSeqRef = useRef(0);
  const activeStreamRef = useRef<ActiveStream | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stickRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  const connected = connection.status === 'connected';
  const baseUrl = connection.baseUrl;
  const pid = connection.info?.pid ?? null;
  const prompt = connected ? '[arthas@' + (pid != null ? pid : '?') + ']$' : '[未连接]$';
  const statusClass =
    connected ? 'is-online' : connection.status === 'connecting' ? 'is-connecting' : connection.status === 'error' ? 'is-error' : 'is-offline';
  const statusText = connected
    ? '已连接 ' + (connection.info ? 'Arthas ' + connection.info.arthasVersion : 'Arthas')
    : connection.status === 'connecting'
      ? '连接中…'
      : connection.status === 'error'
        ? '连接失败'
        : '未连接 Arthas';

  const updateBlock = useCallback((id: number, updater: (block: TerminalBlock) => TerminalBlock) => {
    setBlocks((prev) => prev.map((block) => (block.id === id ? updater(block) : block)));
  }, []);

  const addBlock = useCallback((block: TerminalBlock) => {
    setBlocks((prev) => {
      const next = [...prev, block];
      return next.length > 120 ? next.slice(next.length - 120) : next;
    });
  }, []);

  useEffect(() => {
    if (active) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [active]);

  useEffect(() => {
    const node = bodyRef.current;
    if (node && stickRef.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [blocks]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (connection.status !== 'connected') {
      const stream = activeStreamRef.current;
      if (stream) {
        stream.abort = true;
        stream.stopping = true;
        if (stream.sessionId) {
          void interruptJob(stream.baseUrl, stream.sessionId).catch(() => undefined);
        }
      }
    }
  }, [connection.status]);

  const stopActiveStream = useCallback(() => {
    const stream = activeStreamRef.current;
    if (!stream || stream.stopping) return;
    stream.abort = true;
    stream.stopping = true;
    updateBlock(stream.blockId, (block) => (block.status === 'running' ? { ...block, stopping: true } : block));
    if (stream.sessionId) {
      void interruptJob(stream.baseUrl, stream.sessionId).catch(() => undefined);
    }
  }, [updateBlock]);

  const clearTerminal = useCallback(() => {
    const stream = activeStreamRef.current;
    if (stream) {
      stream.abort = true;
      stream.stopping = true;
      if (stream.sessionId) {
        void interruptJob(stream.baseUrl, stream.sessionId).catch(() => undefined);
      }
      activeStreamRef.current = null;
      setActiveStreamInfo(null);
    }
    setBlocks([]);
    stickRef.current = true;
  }, []);

  const runExec = useCallback(async (blockId: number, command: string, targetBaseUrl: string) => {
    try {
      const outcome = await arthasExec(targetBaseUrl, command, 20000);
      const statusEvent = outcome.results.find((event) => event.type === 'status');
      const statusCode = statusEvent && typeof statusEvent.statusCode === 'number' ? statusEvent.statusCode : null;
      const hasErrorStatus = statusCode != null && statusCode !== 0;
      const rawMessage = typeof outcome.raw.message === 'string' && outcome.raw.message
        ? outcome.raw.message.replace(/^Exec command failed:\s*/, '')
        : null;
      let status: BlockStatus = 'ok';
      let errorText: string | undefined;
      if (outcome.timeExpired) {
        status = 'timeout';
        errorText = '命令执行超时（execTimeout=20000ms），未在限定时间内完成。可对持续观测命令使用 watch / trace / stack / monitor 的流式会话模式。';
      } else if (hasErrorStatus) {
        status = 'error';
        errorText = (statusEvent && typeof statusEvent.message === 'string' && statusEvent.message)
          || rawMessage
          || '命令返回状态码 ' + statusCode;
      } else if (outcome.state && outcome.state !== 'SUCCEEDED') {
        const messageEvent = outcome.results.find((event) => event.type === 'message');
        status = 'error';
        errorText = rawMessage
          || (messageEvent && typeof messageEvent.message === 'string' && messageEvent.message)
          || 'Arthas 返回状态：' + outcome.state;
      }
      updateBlock(blockId, (block) => ({
        ...block,
        status,
        endedAt: Date.now(),
        events: outcome.results,
        raw: outcome.raw,
        errorText,
        eventCount: outcome.results.length
      }));
    } catch (err) {
      updateBlock(blockId, (block) => ({
        ...block,
        status: 'error',
        endedAt: Date.now(),
        errorText: errorMessage(err),
        raw: { error: errorMessage(err) }
      }));
    }
  }, [updateBlock]);

  const runStream = useCallback(async (blockId: number, command: string, targetBaseUrl: string) => {
    const stream: ActiveStream = {
      blockId,
      baseUrl: targetBaseUrl,
      abort: false,
      stopping: false,
      sessionId: null,
      consumerId: null,
      jobId: null
    };
    activeStreamRef.current = stream;
    setActiveStreamInfo({ blockId, command });
    let sessionId: string | null = null;
    let finalStatus: BlockStatus = 'ok';
    let errorText: string | undefined;

    try {
      const session = await initSession(targetBaseUrl);
      sessionId = session.sessionId;
      stream.sessionId = session.sessionId;
      stream.consumerId = session.consumerId;
      updateBlock(blockId, (block) => ({ ...block, sessionId: session.sessionId }));

      if (!stream.abort) {
        const dispatched = await asyncExec(targetBaseUrl, sessionId, command);
        stream.jobId = dispatched.jobId;
        updateBlock(blockId, (block) => ({ ...block, jobId: dispatched.jobId }));
      }

      while (!stream.abort) {
        let pull;
        try {
          pull = await pullResults(targetBaseUrl, sessionId, stream.consumerId as string, STREAM_PULL_TIMEOUT_MS);
        } catch (err) {
          if (stream.abort) break;
          const message = errorMessage(err);
          if (message.includes('超时')) continue;
          throw err;
        }
        if (stream.abort) break;
        const results = pull.results;
        if (results.length === 0) {
          await sleep(120);
          continue;
        }
        if (pull.raw) {
          updateBlock(blockId, (block) => ({
            ...block,
            raw: [...(Array.isArray(block.raw) ? block.raw : []), pull.raw]
          }));
        }
        const displayEvents = results.filter((event) => isVisibleEvent(event) && event.type !== 'status');
        if (displayEvents.length > 0) {
          updateBlock(blockId, (block) => ({
            ...block,
            events: [...block.events, ...displayEvents],
            eventCount: block.eventCount + displayEvents.length
          }));
        }
        const statusEvent = results.find((event) => {
          if (event.type !== 'status') return false;
          if (stream.jobId == null) return true;
          return event.jobId === stream.jobId || event.jobId == null || event.jobId === 0;
        });
        if (statusEvent) {
          const code = typeof statusEvent.statusCode === 'number' ? statusEvent.statusCode : 0;
          if (code !== 0) {
            finalStatus = 'error';
            errorText = typeof statusEvent.message === 'string' && statusEvent.message ? statusEvent.message : '命令返回状态码 ' + code;
          } else {
            finalStatus = 'ok';
          }
          break;
        }
      }

      if (stream.abort) finalStatus = 'stopped';
    } catch (err) {
      if (stream.abort) {
        finalStatus = 'stopped';
      } else {
        finalStatus = 'error';
        errorText = errorMessage(err);
      }
    } finally {
      if (sessionId) {
        if (stream.abort) {
          try { await interruptJob(targetBaseUrl, sessionId); } catch { /* session may already be closed */ }
        }
        try { await closeSession(targetBaseUrl, sessionId); } catch { /* ignore cleanup errors */ }
      }
      if (activeStreamRef.current === stream) {
        activeStreamRef.current = null;
        setActiveStreamInfo(null);
      }
      updateBlock(blockId, (block) => ({
        ...block,
        status: finalStatus,
        endedAt: Date.now(),
        stopping: false,
        errorText: errorText ?? block.errorText,
        raw: Array.isArray(block.raw) ? block.raw : []
      }));
    }
  }, [updateBlock]);

  const submitCommand = useCallback((raw: string) => {
    const command = raw.trim();
    if (!command) return;
    setHistory((prev) => (prev[prev.length - 1] === command ? prev : [...prev.slice(-99), command]));
    setHistoryIndex(-1);
    setInput('');
    stickRef.current = true;

    const id = ++blockSeqRef.current;
    const startedAt = Date.now();
    const base = (command.split(/\s+/)[0] ?? '').replace(/^#/, '');

    if (base === 'clear' || base === 'cls') {
      clearTerminal();
      return;
    }

    if (!connected) {
      addBlock({
        id,
        command,
        startedAt,
        endedAt: Date.now(),
        status: 'error',
        mode: 'exec',
        events: [],
        raw: null,
        errorText: '尚未连接 Arthas。请点击右上角连接状态或「连接」按钮，填写 HTTP 地址后先建立连接。',
        eventCount: 0
      });
      return;
    }

    if (activeStreamRef.current) {
      addBlock({
        id,
        command,
        startedAt,
        endedAt: Date.now(),
        status: 'error',
        mode: 'exec',
        events: [],
        raw: null,
        errorText: '已有流式观测任务正在运行，请先点击该任务的「停止」按钮，再执行新命令。',
        eventCount: 0
      });
      return;
    }

    const streaming = isStreamingCommand(command);
    addBlock({
      id,
      command,
      startedAt,
      status: 'running',
      mode: streaming ? 'stream' : 'exec',
      events: [],
      raw: streaming ? [] : null,
      eventCount: 0
    });
    if (streaming) {
      void runStream(id, command, baseUrl);
    } else {
      void runExec(id, command, baseUrl);
    }
  }, [addBlock, baseUrl, clearTerminal, connected, runExec, runStream]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitCommand(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (history.length === 0) return;
      const next = historyIndex === -1 ? history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(next);
      setInput(history[next]);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (historyIndex === -1) return;
      const next = historyIndex + 1;
      if (next >= history.length) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        setHistoryIndex(next);
        setInput(history[next]);
      }
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      clearTerminal();
    }
  };

  const fillInput = (command: string) => {
    setInput(command);
    setHistoryIndex(-1);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleCopy = (block: TerminalBlock) => {
    const done = () => {
      setCopiedId(block.id);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((current) => (current === block.id ? null : current));
      }, 1400);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(block.command).then(done).catch(() => undefined);
    }
  };

  const handleScroll = () => {
    const node = bodyRef.current;
    if (!node) return;
    stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 64;
  };

  return (
    <div className="page console-page">
      <div className="page-head console-head">
        <div>
          <div className="eyebrow">EMBEDDED TERMINAL · exec / async_session</div>
          <h1>
            Arthas 终端
            <span className="h1-sub">arthas · embedded</span>
          </h1>
          <p className="page-lead">
            向当前连接的 Arthas 执行真实命令；输出按事件类型结构化渲染并可展开原始事件。watch / trace / stack / monitor / tt -t 与无 -n 的 dashboard 自动使用流式会话，可随时停止。
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className={'conn-pill ' + statusClass}
            onClick={openDialog}
            title={'Arthas 服务：' + baseUrlLabel(connection.baseUrl) + ' · 点击设置连接'}
          >
            <span className="status-dot" />
            {statusText}
          </button>
        </div>
      </div>

      <div className="term-shell">
        <div className="term-topbar">
          <div className="term-title">
            <SquareTerminal size={15} />
            <strong>Arthas 终端</strong>
            <span className="term-target mono">
              {prompt} · {connected ? baseUrlLabel(connection.baseUrl) : '未连接'}
            </span>
          </div>
          <div className="term-actions">
            <button type="button" className="term-top-btn" onClick={clearTerminal} disabled={blocks.length === 0 && !activeStreamInfo}>
              <Trash2 size={13} />
              清空
            </button>
            <button type="button" className="term-top-btn" onClick={openPicker} title="选择或切换运行中的 Java 进程">
              <Cpu size={13} />
              选择 JVM
            </button>
            <button type="button" className="term-top-btn" onClick={openDialog}>
              <Settings size={13} />
              连接
            </button>
          </div>
        </div>

        <div className="term-body" ref={bodyRef} onScroll={handleScroll}>
          {blocks.length === 0 ? (
            <div className="term-empty">
              <div className="term-empty-mark"><SquareTerminal size={22} /></div>
              <h3>Arthas Studio 终端已就绪</h3>
              <p>
                {connected
                  ? '已连接 Arthas ' + (connection.info?.arthasVersion ?? '') + (pid != null ? ' · PID ' + pid : '') + '，所有输出均来自真实 HTTP API 响应。'
                  : '当前尚未连接 Arthas。先连接 Arthas HTTP API（本机或远程服务器），再执行命令。'}
              </p>
              {!connected ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={onOpenConnection}>
                  <Plug size={13} />
                  连接 Arthas
                </button>
              ) : (
                <p className="term-empty-hint">
                  点击下方「watch 示例」或「trace 示例」可填入基于 P0 demo-app 的演示命令；也可以直接输入任意 Arthas 命令后按 Enter。
                </p>
              )}
            </div>
          ) : (
            blocks.map((block) => (
              <BlockView
                key={block.id}
                block={block}
                copied={copiedId === block.id}
                onStop={stopActiveStream}
                onCopy={handleCopy}
                onNavigate={onNavigate}
              />
            ))
          )}
        </div>

        <div className="term-dock">
          <div className="term-chips">
            <span className="term-chips-label">快捷</span>
            {QUICK_COMMANDS.map((command) => (
              <button key={command} type="button" className="term-chip" onClick={() => fillInput(command)} title={'填入：' + command}>
                {command}
              </button>
            ))}
            <span className="term-chips-sep" />
            <button type="button" className="term-chip is-sample" onClick={() => fillInput(WATCH_SAMPLE)} title={WATCH_SAMPLE}>
              watch 示例
            </button>
            <button type="button" className="term-chip is-sample" onClick={() => fillInput(TRACE_SAMPLE)} title={TRACE_SAMPLE}>
              trace 示例
            </button>
          </div>
          <form className="term-input-row" onSubmit={handleSubmit}>
            <span className="term-prompt mono">{prompt}</span>
            <input
              ref={inputRef}
              className="term-input mono"
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={connected ? (activeStreamInfo ? '流式任务运行中 · 可先输入下一条命令，停止后再执行' : '输入 Arthas 命令，Enter 执行') : '未连接 Arthas · 点击右上角或「连接」设置地址'}
              spellCheck={false}
              autoComplete="off"
              aria-label="Arthas 命令输入"
            />
            <button type="submit" className="term-send" disabled={!input.trim()} aria-label="执行命令" title="执行命令 (Enter)">
              <Send size={15} />
            </button>
          </form>
          <div className="term-foot-hint">
            <span>Enter 运行 · ↑↓ 历史 · Ctrl+L 清屏</span>
            <span>{activeStreamInfo ? '流式会话运行中：' + activeStreamInfo.command.slice(0, 60) : 'watch / trace / stack / monitor / tt -t / 无 -n 的 dashboard 自动使用流式会话'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
