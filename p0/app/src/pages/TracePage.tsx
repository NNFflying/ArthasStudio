import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Download, Play, Waypoints } from 'lucide-react';
import StreamToolbar from '../components/StreamToolbar';
import { useConnection } from '../state/ConnectionContext';
import { useTasks, type ObsTask } from '../state/TaskContext';
import type { ArthasEvent } from '../lib/arthas';
import {
  buildStackCommand,
  buildTraceCommand,
  defaultStackForm,
  defaultTraceForm,
  downloadText,
  numValue,
  shortClass,
  strValue,
  toCsv,
  type StackForm,
  type TraceForm
} from '../lib/observation';
import { formatNanos, formatDurationMs } from '../lib/format';

const EXAMPLE_CLASS = 'com.acme.demo.OrderService';
const EXAMPLE_METHOD = 'createOrder';

interface TracePageProps {
  active: boolean;
}

interface TraceNodeData {
  className?: string;
  methodName?: string;
  cost?: number;
  totalCost?: number;
  minCost?: number;
  maxCost?: number;
  times?: number;
  lineNumber?: number;
  invoking?: boolean;
  throw?: boolean;
  mark?: string;
  type?: string;
  children?: (TraceNodeData | string)[];
  exception?: string;
  message?: string;
  threadName?: string;
  timestamp?: string;
}

interface TraceCall {
  id: number;
  threadName: string;
  timestamp: string;
  root: TraceNodeData;
  nodeCount: number;
  hasException: boolean;
  hasThrowNode: boolean;
  cost: number;
}

interface AggRow {
  key: string;
  className: string;
  methodName: string;
  totalCost: number;
  selfCost: number;
  calls: number;
  exceptions: number;
  maxCost: number;
}

function toStringNode(node: TraceNodeData | string): TraceNodeData | null {
  if (typeof node === 'string') {
    const text = node;
    const pick = (key: string): string | null => {
      const m = text.match(new RegExp('(?:^|;\\s*)' + key + '=([^;]+)'));
      return m ? m[1].trim() : null;
    };
    const type = pick('type');
    if (!type) return null;
    const parsed: TraceNodeData = { type };
    const cls = pick('className');
    if (cls) parsed.className = cls;
    const method = pick('methodName');
    if (method) parsed.methodName = method;
    const cost = pick('cost');
    if (cost) parsed.cost = Number(cost);
    const totalCost = pick('totalCost');
    if (totalCost) parsed.totalCost = Number(totalCost);
    const minCost = pick('minCost');
    if (minCost) parsed.minCost = Number(minCost);
    const maxCost = pick('maxCost');
    if (maxCost) parsed.maxCost = Number(maxCost);
    const times = pick('times');
    if (times) parsed.times = Number(times);
    const line = pick('lineNumber');
    if (line) parsed.lineNumber = Number(line);
    const exception = pick('exception');
    if (exception) parsed.exception = exception;
    const message = pick('message');
    if (message) parsed.message = message;
    return parsed;
  }
  return node;
}

function flattenCalls(event: ArthasEvent, startId: number): TraceCall[] {
  const wrapper = event.root as TraceNodeData | undefined;
  if (!wrapper) return [];
  const calls: TraceCall[] = [];
  let nextId = startId;
  const children = Array.isArray(wrapper.children) ? wrapper.children : [];
  const candidates: TraceNodeData[] = [];
  const looksLikeThreadRoot = !wrapper.className && children.length > 0;
  if (looksLikeThreadRoot) {
    for (const child of children) {
      const node = toStringNode(child);
      if (node) candidates.push(node);
    }
    if (candidates.length === 0) candidates.push(wrapper);
  } else {
    candidates.push(wrapper);
  }
  for (const root of candidates) {
    let nodeCount = 0;
    let hasThrowNode = false;
    const walk = (node: TraceNodeData) => {
      nodeCount += 1;
      if (node.type === 'throw' || (Array.isArray(node.children) && node.children.some((c) => typeof c !== 'string' && (c.type === 'throw' || c.exception)))) hasThrowNode = true;
      const kids = Array.isArray(node.children) ? node.children : [];
      for (const child of kids) {
        const parsed = toStringNode(child);
        if (parsed) walk(parsed);
      }
    };
    walk(root);
    const cost = root.cost ?? root.totalCost ?? 0;
    calls.push({
      id: ++nextId,
      threadName: strValue(wrapper.threadName) ?? 'unknown',
      timestamp: strValue(wrapper.timestamp) ?? '',
      root,
      nodeCount: numValue(event.nodeCount) ?? nodeCount,
      hasException: Boolean(root.throw) || hasThrowNode || Boolean(root.mark),
      hasThrowNode,
      cost
    });
  }
  return calls;
}

function aggregateHotspots(calls: TraceCall[]): AggRow[] {
  const map = new Map<string, AggRow>();
  const visit = (node: TraceNodeData, isRoot: boolean) => {
    if (node.type !== 'method') return;
    const id = (node.className ?? '') + '.' + (node.methodName ?? '?');
    const total = node.totalCost ?? node.cost ?? 0;
    const self = node.cost ?? total;
    const row = map.get(id) ?? { key: id, className: node.className ?? '', methodName: node.methodName ?? '?', totalCost: 0, selfCost: 0, calls: 0, exceptions: 0, maxCost: 0 };
    row.totalCost += total;
    row.selfCost += self;
    row.calls += 1;
    if (isRoot && node.throw) row.exceptions += 1;
    row.maxCost = Math.max(row.maxCost, total);
    map.set(id, row);
    const kids = Array.isArray(node.children) ? node.children : [];
    for (const child of kids) {
      const parsed = typeof child === 'string' ? toStringNode(child) : child;
      if (parsed) visit(parsed, false);
    }
  };
  for (const call of calls) visit(call.root, true);
  return [...map.values()].sort((a, b) => b.selfCost - a.selfCost || b.totalCost - a.totalCost).slice(0, 12);
}

function TraceNodeRow({ node, depth, maxCost, defaultOpen }: { node: TraceNodeData; depth: number; maxCost: number; defaultOpen: number }) {
  const [open, setOpen] = useState(depth < defaultOpen);
  const isMethod = node.type === 'method';
  const isThrow = node.type === 'throw';
  const cost = node.cost ?? node.totalCost ?? 0;
  const total = node.totalCost ?? cost;
  const denom = maxCost > 0 ? maxCost : 1;
  const pct = Math.max(0, Math.min(100, (total / denom) * 100));
  const kids = (Array.isArray(node.children) ? node.children : []).map((c) => (typeof c === 'string' ? toStringNode(c) : c)).filter((c): c is TraceNodeData => Boolean(c));
  const name = isThrow
    ? (node.exception ?? 'throw') + (node.message ? ': ' + node.message : '')
    : shortClass(node.className ?? '') + '.' + (node.methodName ?? '?') + '()';
  return (
    <div className="trace-node">
      <div className="trace-node-row" style={{ paddingLeft: 4 + depth * 15 }}>
        {kids.length > 0 ? (
          <button type="button" className="trace-toggle" onClick={() => setOpen((v) => !v)} aria-label={open ? '折叠' : '展开'}>{open ? '▾' : '▸'}</button>
        ) : <span className="trace-spacer" />}
        <span className={'trace-node-name mono' + (isThrow ? ' is-throw' : node.throw ? ' is-exception' : '')} title={name}>
          {name}{!isThrow && node.lineNumber != null && node.lineNumber > 0 ? ':' + node.lineNumber : ''}
        </span>
        {node.mark ? <span className="trace-mark">{node.mark}</span> : null}
        {!isThrow ? (
          <>
            <span className="trace-bar"><i style={{ width: (pct > 0 ? Math.max(1.5, pct) : 0).toFixed(1) + '%' }} /></span>
            <span className="trace-cost mono">{formatNanos(total)}</span>
            <span className="trace-pct mono">{pct.toFixed(1)}%</span>
          </>
        ) : (
          <span className="trace-throw-tag">throw</span>
        )}
      </div>
      {open && kids.length > 0 ? (
        <div>{kids.map((child, index) => <TraceNodeRow key={index} node={child} depth={depth + 1} maxCost={maxCost} defaultOpen={defaultOpen} />)}</div>
      ) : null}
    </div>
  );
}

function StackGroup({ call }: { call: TraceCall }) {
  const [open, setOpen] = useState(true);
  const frames = (call.root.children ?? []).filter((c): c is string => typeof c === 'string');
  return (
    <div className={'trace-call-card' + (call.hasException ? ' is-exception' : '')}>
      <button type="button" className="trace-call-head" onClick={() => setOpen((v) => !v)}>
        <span className="trace-call-thread mono">{call.threadName}</span>
        <span className="trace-call-meta mono">{call.timestamp}</span>
        <span className="trace-call-cost mono">{formatNanos(call.cost)}</span>
        {call.hasException ? <span className="trace-call-badge">异常</span> : null}
        <span className="trace-call-chev">{open ? '▾' : '▸'}</span>
      </button>
      {open ? (
        <div className="trace-tree">
          <TraceNodeRow node={call.root} depth={0} maxCost={call.cost} defaultOpen={2} />
        </div>
      ) : null}
    </div>
  );
}

export default function TracePage({ active }: TracePageProps) {
  const { connection } = useConnection();
  const { tasks, startTask, stopTask, clearTask } = useTasks();
  const [mode, setMode] = useState<'trace' | 'stack'>('trace');
  const [traceForm, setTraceForm] = useState<TraceForm>(() => ({ ...defaultTraceForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }));
  const [stackForm, setStackForm] = useState<StackForm>(() => ({ ...defaultStackForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }));
  const [taskId, setTaskId] = useState<number | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [stackFilter, setStackFilter] = useState('');

  const kindTasks = useMemo(() => tasks.filter((t) => t.kind === 'trace' || t.kind === 'stack'), [tasks]);
  useEffect(() => {
    if (taskId != null && tasks.some((t) => t.id === taskId)) return;
    if (kindTasks.length > 0) setTaskId(kindTasks[kindTasks.length - 1].id);
    else if (taskId != null) setTaskId(null);
  }, [tasks, taskId, kindTasks]);
  const task: ObsTask | null = taskId != null ? tasks.find((t) => t.id === taskId) ?? null : null;
  const connected = connection.status === 'connected';
  const isTraceTask = task?.kind === 'trace';
  const isStackTask = task?.kind === 'stack';
  const running = Boolean(task && (task.status === 'starting' || task.status === 'running'));

  const traceCalls = useMemo(() => {
    if (!task || task.kind !== 'trace') return [];
    const out: TraceCall[] = [];
    let nextId = 0;
    for (const event of task.events) {
      if (event.type !== 'trace') continue;
      const calls = flattenCalls(event, nextId);
      nextId += calls.length * 1000;
      out.push(...calls);
    }
    return out;
  }, [task]);
  const hotspots = useMemo(() => aggregateHotspots(traceCalls), [traceCalls]);
  const maxHot = hotspots.reduce((m, h) => Math.max(m, h.totalCost), 1);
  const selectedCall = useMemo(() => traceCalls.find((c) => c.id === selectedCallId) ?? traceCalls[traceCalls.length - 1] ?? null, [traceCalls, selectedCallId]);

  const stackEvents = useMemo(() => (task && task.kind === 'stack' ? task.events.filter((e) => e.type === 'stack') : []), [task]);
  const filteredStack = useMemo(() => {
    const kw = stackFilter.trim().toLowerCase();
    if (!kw) return stackEvents;
    return stackEvents.filter((event) => {
      const name = (strValue(event.threadName) ?? '').toLowerCase();
      const frames = Array.isArray(event.stackTrace) ? (event.stackTrace as Record<string, unknown>[]) : [];
      return name.includes(kw) || frames.some((frame) => ((strValue(frame.className) ?? '') + '.' + (strValue(frame.methodName) ?? '')).toLowerCase().includes(kw));
    });
  }, [stackEvents, stackFilter]);

  const traceCommand = useMemo(() => buildTraceCommand(traceForm), [traceForm]);
  const stackCommand = useMemo(() => buildStackCommand(stackForm), [stackForm]);

  const start = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (mode === 'trace') {
      if (!traceForm.className.trim() || !traceForm.methodName.trim()) { setFormError('请填写类名与方法名。'); return; }
      if (!connected) { setFormError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
      const id = startTask({ kind: 'trace', title: 'trace ' + traceForm.className.trim() + '.' + traceForm.methodName.trim(), command: traceCommand, page: 'trace', ttlSeconds: traceForm.limit.trim() ? null : 300 });
      setTaskId(id);
      setSelectedCallId(null);
    } else {
      if (!stackForm.className.trim() || !stackForm.methodName.trim()) { setFormError('请填写类名与方法名。'); return; }
      if (!connected) { setFormError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
      const id = startTask({ kind: 'stack', title: 'stack ' + stackForm.className.trim() + '.' + stackForm.methodName.trim(), command: stackCommand, page: 'trace', ttlSeconds: 300 });
      setTaskId(id);
    }
  };

  const stop = () => { if (task) void stopTask(task.id); };
  const clearView = () => { if (task) clearTask(task.id); setTaskId(null); setSelectedCallId(null); };

  const exportTraceJson = () => { if (task) downloadText('trace-' + task.id + '.json', JSON.stringify({ command: task.command, calls: traceCalls, hotspots }, null, 2)); };
  const exportTraceCsv = () => {
    if (!task) return;
    const rows = [['hotspot', 'className', 'methodName', 'totalCostNs', 'selfCostNs', 'calls', 'maxCostNs']].concat(
      hotspots.map((h) => [h.key, h.className, h.methodName, String(h.totalCost), String(h.selfCost), String(h.calls), String(h.maxCost)])
    );
    downloadText('trace-hotspots-' + task.id + '.csv', toCsv(rows), 'text/csv');
  };
  const exportStackJson = () => { if (task) downloadText('stack-' + task.id + '.json', JSON.stringify({ command: task.command, stacks: stackEvents }, null, 2)); };

  const copyStack = (event: ArthasEvent) => {
    const frames = Array.isArray(event.stackTrace) ? (event.stackTrace as Record<string, unknown>[]) : [];
    const text = frames.map((f) => 'at ' + String(f.className ?? '') + '.' + String(f.methodName ?? '') + '(' + (f.fileName ? String(f.fileName) : 'Unknown Source') + (numValue(f.lineNumber) != null && (numValue(f.lineNumber) as number) >= 0 ? ':' + String(f.lineNumber) : '') + ')').join('\n');
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).catch(() => undefined);
  };

  return (
    <div className="page trace-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">TRACE / STACK · 链路分析与调用栈（独立 Arthas 会话）</div>
          <h1>链路分析 <span className="h1-sub">trace · stack</span></h1>
          <p className="page-lead">Trace 模式渲染每次调用的耗时调用树与跨调用热点聚合；Stack 模式按线程展示调用路径并高亮应用帧。</p>
        </div>
        <div className="page-actions">
          <div className="obs-seg" role="tablist" aria-label="模式切换">
            <button type="button" role="tab" aria-selected={mode === 'trace'} className={mode === 'trace' ? 'is-active' : ''} onClick={() => { setMode('trace'); setFormError(null); }}>Trace</button>
            <button type="button" role="tab" aria-selected={mode === 'stack'} className={mode === 'stack' ? 'is-active' : ''} onClick={() => { setMode('stack'); setFormError(null); }}>Stack</button>
          </div>
        </div>
      </div>

      <div className="obs-layout">
        <form className="card obs-form" onSubmit={start}>
          <div className="obs-form-head">
            <h2><Waypoints size={15} /> {mode === 'trace' ? 'Trace 构建器' : 'Stack 构建器'}</h2>
            <span className="obs-form-phase">{mode}</span>
          </div>

          {mode === 'trace' ? (
            <>
              <div className="obs-field-grid">
                <label className="obs-field"><span>类名 <i>className</i></span><input type="text" className="obs-input mono" value={traceForm.className} onChange={(e) => setTraceForm({ ...traceForm, className: e.target.value })} placeholder="com.example.Service" spellCheck={false} /></label>
                <label className="obs-field"><span>方法名 <i>methodName</i></span><input type="text" className="obs-input mono" value={traceForm.methodName} onChange={(e) => setTraceForm({ ...traceForm, methodName: e.target.value })} placeholder="method" spellCheck={false} /></label>
              </div>
              <label className="obs-field"><span>条件表达式 <i>condition（可选）</i></span><input type="text" className="obs-input mono" value={traceForm.condition} onChange={(e) => setTraceForm({ ...traceForm, condition: e.target.value })} placeholder="params[0].quantity > 1" spellCheck={false} /></label>
              <div className="obs-field-grid obs-grid-4">
                <label className="obs-field"><span>次数 -n</span><input type="text" className="obs-input mono" value={traceForm.limit} onChange={(e) => setTraceForm({ ...traceForm, limit: e.target.value })} placeholder="10" /></label>
                <label className="obs-field"><span>慢调用阈值 <i>#cost &gt; N ms</i></span><input type="text" className="obs-input mono" value={traceForm.costThreshold} onChange={(e) => setTraceForm({ ...traceForm, costThreshold: e.target.value })} placeholder="如 50" /></label>
                <label className="obs-field"><span>ClassLoader -c</span><input type="text" className="obs-input mono" value={traceForm.classLoader} onChange={(e) => setTraceForm({ ...traceForm, classLoader: e.target.value })} placeholder="可选" /></label>
              </div>
              <div className="obs-field-grid">
                <label className="obs-field"><span>排除类模式 <i>--exclude-class-pattern</i></span><input type="text" className="obs-input mono" value={traceForm.excludeClass} onChange={(e) => setTraceForm({ ...traceForm, excludeClass: e.target.value })} placeholder="com.example.Filter" spellCheck={false} /></label>
                <label className="obs-field"><span>最大匹配 -m</span><input type="text" className="obs-input mono" value={traceForm.maxMatch} onChange={(e) => setTraceForm({ ...traceForm, maxMatch: e.target.value })} placeholder="可选" /></label>
              </div>
              <div className="obs-check-row">
                <label className={'obs-toggle' + (traceForm.skipJdk ? ' is-on' : '')}><input type="checkbox" checked={traceForm.skipJdk} onChange={(e) => setTraceForm({ ...traceForm, skipJdk: e.target.checked })} /><span>跳过 JDK 方法</span></label>
                <label className={'obs-toggle' + (traceForm.verbose ? ' is-on' : '')}><input type="checkbox" checked={traceForm.verbose} onChange={(e) => setTraceForm({ ...traceForm, verbose: e.target.checked })} /><span>-v 显示行号</span></label>
                <label className={'obs-toggle' + (traceForm.regex ? ' is-on' : '')}><input type="checkbox" checked={traceForm.regex} onChange={(e) => setTraceForm({ ...traceForm, regex: e.target.checked })} /><span>-E 正则</span></label>
              </div>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{traceCommand}</code></div>
            </>
          ) : (
            <>
              <div className="obs-field-grid">
                <label className="obs-field"><span>类名 <i>className</i></span><input type="text" className="obs-input mono" value={stackForm.className} onChange={(e) => setStackForm({ ...stackForm, className: e.target.value })} placeholder="com.example.Service" spellCheck={false} /></label>
                <label className="obs-field"><span>方法名 <i>methodName</i></span><input type="text" className="obs-input mono" value={stackForm.methodName} onChange={(e) => setStackForm({ ...stackForm, methodName: e.target.value })} placeholder="method" spellCheck={false} /></label>
              </div>
              <label className="obs-field"><span>条件表达式 <i>condition（可选）</i></span><input type="text" className="obs-input mono" value={stackForm.condition} onChange={(e) => setStackForm({ ...stackForm, condition: e.target.value })} placeholder="params[0].quantity > 1" spellCheck={false} /></label>
              <div className="obs-field-grid obs-grid-4">
                <label className="obs-field"><span>次数 -n</span><input type="text" className="obs-input mono" value={stackForm.limit} onChange={(e) => setStackForm({ ...stackForm, limit: e.target.value })} placeholder="5" /></label>
                <label className="obs-field"><span>ClassLoader -c</span><input type="text" className="obs-input mono" value={stackForm.classLoader} onChange={(e) => setStackForm({ ...stackForm, classLoader: e.target.value })} placeholder="可选" /></label>
                <label className="obs-field"><span>最大匹配 -m</span><input type="text" className="obs-input mono" value={stackForm.maxMatch} onChange={(e) => setStackForm({ ...stackForm, maxMatch: e.target.value })} placeholder="可选" /></label>
              </div>
              <div className="obs-check-row">
                <label className={'obs-toggle' + (stackForm.regex ? ' is-on' : '')}><input type="checkbox" checked={stackForm.regex} onChange={(e) => setStackForm({ ...stackForm, regex: e.target.checked })} /><span>-E 正则</span></label>
              </div>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{stackCommand}</code></div>
            </>
          )}

          {formError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {formError}</div> : null}

          <div className="obs-form-actions">
            <button type="submit" className="btn btn-primary" disabled={running}><Play size={14} />{running ? '任务运行中…' : mode === 'trace' ? '启动 trace' : '启动 stack'}</button>
            <button type="button" className="btn" disabled={running} onClick={() => { if (mode === 'trace') setTraceForm({ ...defaultTraceForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }); else setStackForm({ ...defaultStackForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }); setFormError(null); }}>重置示例</button>
          </div>
          {kindTasks.length > 0 ? (
            <div className="obs-task-list">
              <span className="obs-task-list-label">本页任务</span>
              {kindTasks.map((t) => (
                <button type="button" key={t.id} className={'obs-task-item' + (t.id === taskId ? ' is-active' : '')} onClick={() => { setTaskId(t.id); setSelectedCallId(null); setMode(t.kind === 'stack' ? 'stack' : 'trace'); }}>
                  <span className={'obs-task-dot is-' + t.status} />#{t.id} {t.kind} · {t.command.slice(0, 44)}{t.command.length > 44 ? '…' : ''}
                </button>
              ))}
            </div>
          ) : null}
        </form>

        <div className="obs-results">
          <StreamToolbar
            task={task}
            label={task ? task.kind + ' · ' + task.title : mode === 'trace' ? '尚未启动 trace 任务' : '尚未启动 stack 任务'}
            onStop={running ? stop : undefined}
            onClear={!running && task ? clearView : undefined}
            hint={isTraceTask ? 'trace 返回的调用树按线程包装拆分；AtExceptionExit 等异常节点会以红色标出。' : '应用帧（非 java./jdk./sun./com.taobao.arthas）高亮显示。'}
          />
          {task && task.status === 'error' && task.errorText ? (
            <div className="obs-error large" role="alert">
              <AlertTriangle size={15} />
              <span>
                {task.errorText}
                {/No class or method is affected/i.test(task.errorText) ? (
                  <span className="obs-error-tip">
                    常见原因：目标方法被前一次观测/增强占用、类尚未加载或方法签名不匹配。可尝试在终端执行 <code>reset {traceForm.className.trim() || '<class>'}</code> 后重试，或确认该类已被 JVM 加载（<code>sc {traceForm.className.trim() || '<class>'}</code>）。
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}

          {isTraceTask && traceCalls.length > 0 ? (
            <>
              <div className="obs-stats-row">
                <div className="obs-stat"><span>调用次数</span><b className="mono">{traceCalls.length}</b></div>
                <div className="obs-stat"><span>异常调用</span><b className="mono">{traceCalls.filter((c) => c.hasException).length}</b></div>
                <div className="obs-stat"><span>最慢调用</span><b className="mono">{formatNanos(Math.max(...traceCalls.map((c) => c.cost)))}</b></div>
                <div className="obs-stat"><span>热点节点</span><b className="mono">{hotspots.length}</b></div>
                <div className="obs-export"><button type="button" className="btn btn-sm" onClick={exportTraceJson}><Download size={12} /> JSON</button><button type="button" className="btn btn-sm" onClick={exportTraceCsv}><Download size={12} /> CSV</button></div>
              </div>

              <section className="card obs-card">
                <div className="obs-card-head"><h3>调用树</h3><span className="mono">{traceCalls.length} 次调用 · 点击行折叠</span></div>
                <div className="trace-calls">
                  {traceCalls.map((call) => (
                    <div key={call.id} className={'trace-call-card' + (call.hasException ? ' is-exception' : '') + (selectedCall?.id === call.id ? ' is-selected' : '')}>
                      <button type="button" className="trace-call-head" onClick={() => setSelectedCallId(call.id === selectedCall?.id ? null : call.id)}>
                        <span className="trace-call-thread mono">{call.threadName}</span>
                        <span className={'trace-call-method mono'}>{shortClass(call.root.className ?? '')}.{call.root.methodName ?? '?'}()</span>
                        <span className="trace-call-meta mono">{call.timestamp}</span>
                        <span className="trace-call-cost mono">{formatNanos(call.cost)}</span>
                        <span className="trace-call-nodes mono">{call.nodeCount} 节点</span>
                        {call.hasException ? <span className="trace-call-badge">异常</span> : null}
                        <span className="trace-call-chev">{selectedCall?.id === call.id ? '▾' : '▸'}</span>
                      </button>
                      {selectedCall?.id === call.id ? (
                        <div className="trace-tree">
                          <TraceNodeRow node={call.root} depth={0} maxCost={call.cost} defaultOpen={2} />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>

              <section className="card obs-card">
                <div className="obs-card-head"><h3>热点聚合 Top {hotspots.length}</h3><span>跨调用聚合 · 按 self 耗时排序</span></div>
                <div className="trace-hotspots">
                  {hotspots.map((row) => (
                    <div className="trace-hot-row" key={row.key} title={row.key}>
                      <span className="trace-hot-name mono">{shortClass(row.className)}.{row.methodName}()</span>
                      <span className="trace-bar"><i style={{ width: Math.max(2, (row.totalCost / maxHot) * 100).toFixed(1) + '%' }} /></span>
                      <span className="trace-hot-total mono">{formatNanos(row.totalCost)}</span>
                      <span className="trace-hot-self mono">self {formatNanos(row.selfCost)}</span>
                      <span className="trace-hot-calls mono">{row.calls} 次</span>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : null}

          {isStackTask && stackEvents.length > 0 ? (
            <>
              <div className="obs-stats-row">
                <div className="obs-stat"><span>调用栈</span><b className="mono">{stackEvents.length}</b></div>
                <div className="obs-stat"><span>线程数</span><b className="mono">{new Set(stackEvents.map((e) => strValue(e.threadName) ?? '')).size}</b></div>
                <div className="obs-export"><button type="button" className="btn btn-sm" onClick={exportStackJson}><Download size={12} /> JSON</button></div>
              </div>
              <div className="obs-filter-row">
                <input type="text" className="obs-input obs-filter-input mono" value={stackFilter} onChange={(e) => setStackFilter(e.target.value)} placeholder="按线程名或帧名筛选" aria-label="筛选调用栈" />
                <span className="obs-filter-count">{filteredStack.length} / {stackEvents.length}</span>
              </div>
              <div className="trace-stack-list">
                {filteredStack.map((event, index) => {
                  const frames = Array.isArray(event.stackTrace) ? (event.stackTrace as Record<string, unknown>[]) : [];
                  const threadName = strValue(event.threadName) ?? '(unnamed)';
                  const isApp = (cls: string) => !/^(java\.|javax\.|jdk\.|sun\.|com\.sun\.|com\.taobao\.arthas\.|com\.alibaba\.arthas\.)/.test(cls);
                  return (
                    <section className="card trace-stack-card" key={index}>
                      <div className="trace-stack-head">
                        <span className="trace-call-thread mono">{threadName}</span>
                        {event.daemon ? <span className="term-tag">daemon</span> : null}
                        {event.priority != null ? <span className="term-tag">prio {String(event.priority)}</span> : null}
                        {strValue(event.ts) ? <span className="trace-call-meta mono">{strValue(event.ts)}</span> : null}
                        <span className="trace-stack-count mono">{frames.length} 帧</span>
                        <button type="button" className="btn btn-sm" onClick={() => copyStack(event)}>复制调用栈</button>
                      </div>
                      <ol className="trace-stack-frames">
                        {frames.slice(0, 24).map((frame, fi) => {
                          const cls = strValue(frame.className) ?? '?';
                          const app = isApp(cls);
                          const line = numValue(frame.lineNumber);
                          return (
                            <li key={fi} className={'trace-frame' + (app ? ' is-app' : '')}>
                              <span className="trace-frame-at">at</span>
                              <span className="trace-frame-class mono">{cls}.{strValue(frame.methodName) ?? '?'}</span>
                              <span className="trace-frame-loc mono">({strValue(frame.fileName) ?? 'Unknown Source'}{line != null && line >= 0 ? ':' + line : ''})</span>
                            </li>
                          );
                        })}
                      </ol>
                      {frames.length > 24 ? <div className="term-note">仅展示前 24 帧，完整内容可复制或导出 JSON。</div> : null}
                    </section>
                  );
                })}
              </div>
            </>
          ) : null}

          {!task || (!running && traceCalls.length === 0 && stackEvents.length === 0) ? (
            <div className="card obs-empty">
              <div className="obs-empty-icon"><Waypoints size={22} /></div>
              <h3>{running ? '正在监听方法调用…' : mode === 'trace' ? '配置 Trace 查询后启动链路分析' : '配置 Stack 查询后启动调用栈捕获'}</h3>
              <p>示例类与方法来自 P0 演示应用；标准化 trace / stack 命令在独立会话中执行，并可随时在工具栏或任务中心停止。</p>
            </div>
          ) : null}

          {task ? (
            <details className="obs-raw obs-events-raw">
              <summary>原始事件（{task.events.length} 个事件 · {task.rawCount} 次拉取）</summary>
              <pre>{JSON.stringify(task.events.slice(-40), null, 2)}</pre>
            </details>
          ) : null}
          <span className="hidden-tick" aria-hidden="true">{active ? 'active' : 'idle'}</span>
        </div>
      </div>
    </div>
  );
}

export { StackGroup };
