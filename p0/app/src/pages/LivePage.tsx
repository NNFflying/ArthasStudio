import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Gauge,
  Layers,
  MemoryStick,
  Pause,
  Play,
  RefreshCw,
  Settings,
  SquareTerminal,
  Timer
} from 'lucide-react';
import ConnectionForm from '../components/ConnectionForm';
import { baseUrlLabel } from '../lib/arthas';
import TimeSeriesChart, { type ChartMarker, type ChartSeries } from '../components/TimeSeriesChart';
import {
  formatCapacity,
  formatClock,
  formatDurationMs,
  formatGcName,
  formatMiB,
  formatMiBValue,
  formatPercent,
  formatPoolName,
  formatUptime,
  threadStateMeta
} from '../lib/format';
import type { PageId } from '../navigation';
import { useConnection } from '../state/ConnectionContext';
import { useJvmPicker } from '../state/JvmPickerContext';
import { useLive, type DashboardThread, type MemoryPool } from '../state/LiveContext';

interface LivePageProps {
  onNavigate: (page: PageId) => void;
}

const STATE_ORDER = ['RUNNABLE', 'WAITING', 'TIMED_WAITING', 'BLOCKED', 'NEW', 'TERMINATED'];
const POOL_VIEW_KEY = 'arthas-studio-pool-view';
const TIME_WINDOW_KEY = 'arthas-studio-live-window';
const TIME_WINDOWS = [60_000, 300_000, 900_000] as const;
type PoolView = 'bars' | 'chart';
type TimeWindow = typeof TIME_WINDOWS[number];

function initialPoolView(): PoolView {
  try {
    return window.localStorage.getItem(POOL_VIEW_KEY) === 'chart' ? 'chart' : 'bars';
  } catch {
    return 'bars';
  }
}

function initialTimeWindow(): TimeWindow {
  try {
    const stored = Number(window.localStorage.getItem(TIME_WINDOW_KEY));
    return TIME_WINDOWS.includes(stored as TimeWindow) ? stored as TimeWindow : 300_000;
  } catch {
    return 300_000;
  }
}

function survivorRank(lower: string): number | null {
  const isSurvivor = lower.includes('survivor') || /(^|[^a-z0-9])s[0-2]([^a-z0-9]|$)/.test(lower);
  if (!isSurvivor) return null;
  if (/(^|[^a-z0-9])s2([^a-z0-9]|$)/.test(lower) || /survivor[\s_-]*2\b/.test(lower)) return 22;
  if (/(^|[^a-z0-9])s1([^a-z0-9]|$)/.test(lower) || /survivor[\s_-]*1\b/.test(lower)) return 21;
  return 21;
}

function heapPoolRank(name: string): number {
  const lower = name.toLowerCase();
  if (lower.includes('eden')) return 10;
  const survivor = survivorRank(lower);
  if (survivor != null) return survivor;
  if (lower.includes('old') || lower.includes('tenured')) return 30;
  return 40;
}

function nonheapPoolRank(name: string): number {
  const lower = name.toLowerCase();
  if (lower.includes('metaspace')) return 10;
  if (lower.includes('compressed') || lower.includes('class space') || lower.includes('class_space')) return 20;
  if (lower.includes('code')) return 30;
  return 40;
}

function orderPools(pools: MemoryPool[], ranker: (name: string) => number): MemoryPool[] {
  return pools
    .map((pool, index) => ({ pool, index }))
    .sort((a, b) => ranker(a.pool.name) - ranker(b.pool.name) || a.index - b.index)
    .map((item) => item.pool);
}

function shortPoolLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes('eden')) return 'Eden';
  const survivor = survivorRank(lower);
  if (survivor != null) {
    if (survivor === 22) return 'S2';
    if (/(^|[^a-z0-9])s1([^a-z0-9]|$)/.test(lower) || /survivor[\s_-]*1\b/.test(lower)) return 'S1';
    return 'Survivor';
  }
  if (lower.includes('old') || lower.includes('tenured')) return 'Old';
  if (lower.includes('metaspace')) return 'Meta';
  if (lower.includes('compressed') || lower.includes('class space') || lower.includes('class_space')) return 'Class';
  if (lower.includes('codeheap')) {
    if (lower.includes('non-nmethods')) return 'Code N';
    if (lower.includes('non-profiled')) return 'Code NP';
    if (lower.includes('profiled')) return 'Code P';
    return 'CodeHeap';
  }
  if (lower.includes('codecache') || lower.includes('code cache')) return 'CodeCache';
  return formatPoolName(name);
}

function PoolRow({ pool, compact = false }: { pool: MemoryPool; compact?: boolean }) {
  const usagePct = pool.total > 0 ? Math.max(0, Math.min(100, (pool.used / pool.total) * 100)) : 0;
  const maxLabel = pool.max ? formatCapacity(pool.max) : '未定义';
  return (
    <div className={'pool-row' + (compact ? ' is-compact' : '')}>
      <div className="pool-row-top">
        <span className="pool-name" title={pool.name}>{formatPoolName(pool.name)}</span>
        <span className="pool-val mono">{formatMiBValue(pool.used)} / {formatMiBValue(pool.total)} MiB</span>
      </div>
      <div className="pool-bar" aria-label={'已使用 ' + formatMiB(pool.used) + ' / 已提交 ' + formatMiB(pool.total)}>
        <i style={{ width: usagePct.toFixed(1) + '%' }} />
      </div>
      <div className="pool-sub">
        占已提交 {usagePct.toFixed(1)}% · Max {maxLabel}
      </div>
    </div>
  );
}

function PoolBarGroup({
  title,
  totalLabel,
  pools,
  kind,
  empty
}: {
  title: string;
  totalLabel: string;
  pools: MemoryPool[];
  kind: 'heap' | 'nonheap';
  empty: string;
}) {
  const displayPools = pools.slice(0, 8);
  return (
    <div className={'pool-chart-group is-' + kind}>
      <div className="pool-chart-head">
        <span>{title}</span>
        <span className="mono">{totalLabel}</span>
      </div>
      {displayPools.length === 0 ? (
        <div className="pool-more">{empty}</div>
      ) : (
        <div className="pool-bars" role="img" aria-label={title + '占已提交比例柱状图'}>
          {displayPools.map((pool) => {
            const pct = pool.total > 0 ? Math.max(0, Math.min(100, (pool.used / pool.total) * 100)) : 0;
            const fullName = formatPoolName(pool.name);
            const detail = fullName + ' · 已用 ' + formatMiB(pool.used) + ' / 已提交 ' + formatMiB(pool.total) + ' · 占已提交 ' + pct.toFixed(1) + '%';
            return (
              <div className="pool-bar-item" key={pool.name} title={detail}>
                <span className="pool-bar-pct mono">{pct.toFixed(1)}%</span>
                <div className="pool-bar-track" aria-hidden="true">
                  <span
                    className="pool-bar-fill"
                    style={{ height: (pct > 0 ? Math.max(2, pct) : 0).toFixed(1) + '%' }}
                  />
                </div>
                <span className="pool-bar-name">{shortPoolLabel(pool.name)}</span>
                <span className="pool-bar-used mono">{formatMiBValue(pool.used, 1)} MiB</span>
              </div>
            );
          })}
        </div>
      )}
      {pools.length > 8 ? <div className="pool-more">另有 {pools.length - 8} 个区域未展示</div> : null}
    </div>
  );
}

function topThreadsOf(threads: DashboardThread[]): DashboardThread[] {
  return [...threads]
    .sort((a, b) => b.cpu - a.cpu || b.deltaTime - a.deltaTime || b.time - a.time)
    .slice(0, 8);
}

export default function LivePage({ onNavigate }: LivePageProps) {
  const { connection, openDialog } = useConnection();
  const { openPicker } = useJvmPicker();
  const { samples, latest, paused, setPaused, intervalMs, setIntervalMs, refreshNow, lastError, lastUpdatedAt, fetchCount, loading, sampling } = useLive();

  const [poolView, setPoolView] = useState<PoolView>(initialPoolView);
  const [timeWindowMs, setTimeWindowMs] = useState<TimeWindow>(initialTimeWindow);

  useEffect(() => {
    try {
      window.localStorage.setItem(POOL_VIEW_KEY, poolView);
    } catch {
      // ignore storage failures
    }
  }, [poolView]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TIME_WINDOW_KEY, String(timeWindowMs));
    } catch {
      // ignore storage failures
    }
  }, [timeWindowMs]);

  const visibleSamples = useMemo(() => {
    if (samples.length === 0) return [];
    const cutoff = samples[samples.length - 1].receivedAt - timeWindowMs;
    const firstVisible = samples.findIndex((sample) => sample.receivedAt >= cutoff);
    return firstVisible <= 0 ? samples : samples.slice(firstVisible);
  }, [samples, timeWindowMs]);

  const topThreads = useMemo(() => (latest ? topThreadsOf(latest.threads) : []), [latest]);
  const orderedHeapPools = useMemo(
    () => (latest ? orderPools(latest.heapPools, heapPoolRank) : []),
    [latest]
  );
  const orderedNonheapPools = useMemo(
    () => (latest ? orderPools(latest.nonheapPools, nonheapPoolRank) : []),
    [latest]
  );
  const peakThreads = useMemo(
    () => visibleSamples.reduce((max, sample) => Math.max(max, sample.threadCount), 0),
    [visibleSamples]
  );
  const stateKeys = useMemo(() => {
    if (!latest) return [];
    const present = Object.keys(latest.threadStates).filter((key) => (latest.threadStates[key] ?? 0) > 0);
    const ordered = STATE_ORDER.filter((key) => present.includes(key));
    const extras = present.filter((key) => !STATE_ORDER.includes(key)).sort();
    return [...ordered, ...extras];
  }, [latest]);
  const chartTimestamps = useMemo(() => visibleSamples.map((sample) => sample.receivedAt), [visibleSamples]);
  const heapSeries = useMemo<ChartSeries[]>(
    () => [
      { label: '已用堆', color: 'var(--chart-heap)', values: visibleSamples.map((sample) => sample.heapUsed / 1048576), area: true },
      { label: '已提交', color: 'var(--chart-heap-2)', values: visibleSamples.map((sample) => sample.heapCommitted / 1048576), area: false, dashed: true }
    ],
    [visibleSamples]
  );
  const threadSeries = useMemo<ChartSeries[]>(
    () => [
      { label: '活跃线程', color: 'var(--chart-threads)', values: visibleSamples.map((sample) => sample.threadCount), area: true },
      { label: 'RUNNABLE', color: 'var(--chart-runnable)', values: visibleSamples.map((sample) => sample.runnableCount), area: false }
    ],
    [visibleSamples]
  );
  const trendStateKeys = useMemo(() => {
    const present = new Set<string>();
    for (const sample of visibleSamples) {
      for (const [state, count] of Object.entries(sample.threadStates)) {
        if (count > 0) present.add(state);
      }
    }
    const ordered = STATE_ORDER.filter((state) => present.has(state));
    const extras = [...present].filter((state) => !STATE_ORDER.includes(state)).sort();
    return [...ordered, ...extras];
  }, [visibleSamples]);
  const threadStateSeries = useMemo<ChartSeries[]>(
    () => trendStateKeys.map((state) => {
      const meta = threadStateMeta(state);
      return {
        label: meta.label,
        color: 'var(--' + meta.cls + ')',
        values: visibleSamples.map((sample) => sample.threadStates[state] ?? 0),
        area: true,
        stackId: 'thread-state'
      };
    }),
    [visibleSamples, trendStateKeys]
  );
  const sampleWindowMs = visibleSamples.length > 1
    ? Math.max(0, visibleSamples[visibleSamples.length - 1].receivedAt - visibleSamples[0].receivedAt)
    : 0;

  const gcMarkers = useMemo<ChartMarker[]>(() => {
    const markers: ChartMarker[] = [];
    for (let i = 1; i < visibleSamples.length; i++) {
      const prev = visibleSamples[i - 1];
      const cur = visibleSamples[i];
      const countDelta = cur.gcCountTotal - prev.gcCountTotal;
      const timeDelta = cur.gcTimeTotal - prev.gcTimeTotal;
      if (countDelta <= 0 && timeDelta <= 0) continue;
      // Attribute the pause to the collector(s) whose counter advanced in this interval.
      const changed: string[] = [];
      for (const gc of cur.gc) {
        const before = prev.gc.find((p) => p.name === gc.name);
        if (!before) continue;
        if (gc.count > before.count || gc.time > before.time) {
          changed.push(formatGcName(gc.name) + (gc.time > before.time ? ' +' + (gc.time - before.time) + 'ms' : ''));
        }
      }
      markers.push({
        index: i,
        label: 'GC',
        detail: changed.join(' · ') || undefined,
        count: Math.max(0, countDelta),
        timeMs: Math.max(0, timeDelta)
      });
    }
    return markers;
  }, [visibleSamples]);

  const deltas = useMemo(() => {
    if (samples.length < 2) return { gcCount: 0, gcTime: 0 };
    const prev = samples[samples.length - 2];
    const last = samples[samples.length - 1];
    return {
      gcCount: Math.max(0, last.gcCountTotal - prev.gcCountTotal),
      gcTime: Math.max(0, last.gcTimeTotal - prev.gcTimeTotal)
    };
  }, [samples]);

  const connected = connection.status === 'connected';
  const connecting = connection.status === 'connecting';
  const statusClass =
    connected ? 'is-online' : connecting ? 'is-connecting' : connection.status === 'error' ? 'is-error' : 'is-offline';
  const statusText = connected
    ? '已连接 ' + (connection.info ? 'Arthas ' + connection.info.arthasVersion : 'Arthas')
    : connecting
      ? '连接中…'
      : connection.status === 'error'
        ? '连接失败'
        : '未连接 Arthas';

  return (
    <div className="page live-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">LIVE JVM · dashboard 实时采样</div>
          <h1>
            实时监控
            <span className="h1-sub">dashboard · live</span>
          </h1>
          <p className="page-lead">
            通过 Arthas HTTP API 持续采样 dashboard 事件，实时绘制堆内存、线程与 GC 指标；所有图表都来自真实返回，不生成模拟数据。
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
          <button type="button" className="btn" onClick={openPicker} title="选择或切换正在运行的 Java 进程">
            <Cpu size={14} />
            选择 JVM
          </button>
          <button type="button" className="btn" onClick={() => onNavigate('console')}>
            <SquareTerminal size={14} />
            打开 Arthas 终端
          </button>
        </div>
      </div>

      {!connected ? (
        <>
          <section className="card live-connect">
            <div className="live-connect-copy">
              <div className="live-connect-icon"><Gauge size={22} /></div>
              <h2>连接正在运行的 Arthas，开始实时监控</h2>
              <p>
                连接后按所选间隔执行 <code>dashboard -n 1 -i 500</code>，解析堆 / 非堆 / GC / 线程事件并绘制趋势。
                采样与终端共用同一个 HTTP API 连接。
              </p>
              <ul className="live-connect-points">
                <li><MemoryStick size={15} /><span>堆内存、已提交与各内存池实时趋势</span></li>
                <li><Cpu size={15} /><span>线程状态分布、最忙线程与 CPU 采样</span></li>
                <li><Timer size={15} /><span>GC 收集器次数 / 耗时与 JVM 运行时信息</span></li>
              </ul>
            </div>
            <div className="live-connect-form">
              <ConnectionForm />
            </div>
          </section>

          <section className="live-steps">
            <div className="card live-step">
              <span className="live-step-no">01</span>
              <div>
                <h3>启动目标 JVM</h3>
                <p>P0 演示应用启动日志会打印 <code>DEMO_READY pid=…</code>。</p>
                <code className="live-code">java -jar p0/demo-app/target/demo-app.jar</code>
              </div>
            </div>
            <div className="card live-step">
              <span className="live-step-no">02</span>
              <div>
                <h3>附加 Arthas 并开启 HTTP 端口</h3>
                <p>使用上一步的 PID 附加，HTTP API 默认监听 8563。</p>
                <code className="live-code">java -jar p0/tools/arthas-boot.jar --attach-only --http-port 8563 --telnet-port 3658 &lt;pid&gt;</code>
              </div>
            </div>
            <div className="card live-step">
              <span className="live-step-no">03</span>
              <div>
                <h3>回到这里连接</h3>
                <p>默认地址 <code>http://127.0.0.1:8563</code>；远程服务器可填写 <code>http://服务器IP:8563</code> 或使用 SSH 隧道。连接成功后立即开始采样。</p>
                <button type="button" className="btn btn-sm" onClick={openDialog}>
                  <Settings size={13} />
                  打开连接设置
                </button>
              </div>
            </div>
          </section>
        </>
      ) : null}

      {connected ? (
        <>
          <div className="card live-toolbar">
            <div className="live-toolbar-left">
              <span className={'live-state ' + (sampling ? 'is-sampling' : 'is-paused')}>
                <i />
                {sampling ? '实时采样中' : '采样已暂停'}
              </span>
              <span className="live-toolbar-meta">
                每 {intervalMs / 1000}s 采样 · 已接收 <b className="mono">{fetchCount}</b> 帧
                {lastUpdatedAt ? ' · 最近更新 ' + formatClock(lastUpdatedAt) : ''}
              </span>
            </div>
            <div className="live-toolbar-actions">
              <label className="live-interval">
                时间范围
                <select
                  className="select live-select"
                  value={timeWindowMs}
                  onChange={(event) => setTimeWindowMs(Number(event.target.value) as TimeWindow)}
                  aria-label="图表时间范围"
                >
                  <option value={60_000}>1 分钟</option>
                  <option value={300_000}>5 分钟</option>
                  <option value={900_000}>15 分钟</option>
                </select>
              </label>
              <label className="live-interval">
                采样间隔
                <select
                  className="select live-select"
                  value={intervalMs}
                  onChange={(event) => setIntervalMs(Number(event.target.value))}
                  aria-label="采样间隔"
                >
                  <option value={1000}>1 秒</option>
                  <option value={2000}>2 秒</option>
                  <option value={3000}>3 秒</option>
                </select>
              </label>
              <button type="button" className="btn btn-sm" onClick={() => setPaused((value) => !value)}>
                {paused ? <Play size={13} /> : <Pause size={13} />}
                {paused ? '继续采样' : '暂停'}
              </button>
              <button type="button" className="btn btn-sm" onClick={refreshNow} disabled={paused}>
                <RefreshCw size={13} className={loading ? 'spin' : ''} />
                立即采样
              </button>
              <button type="button" className="btn btn-sm" onClick={openDialog}>
                <Settings size={13} />
                连接设置
              </button>
            </div>
          </div>

          {lastError ? (
            <div className="live-alert" role="alert">
              <AlertTriangle size={15} />
              <span>
                最近一次采样失败：{lastError}
                {latest ? '（图表保留上次成功数据，后台继续重试）' : ''}
              </span>
              <button type="button" className="btn btn-sm" onClick={refreshNow} disabled={paused}>立即重试</button>
            </div>
          ) : null}

          {!latest ? (
            <div className="card live-waiting">
              <RefreshCw size={20} className={paused ? '' : 'spin'} />
              <div>
                <h3>{paused ? '采样已暂停' : '已连接 Arthas，等待首个 dashboard 采样…'}</h3>
                <p>
                  {connection.info ? 'Arthas ' + connection.info.arthasVersion : 'Arthas'}
                  {connection.info?.pid != null ? ' · PID ' + connection.info.pid : ''}
                  {' · ' + baseUrlLabel(connection.baseUrl)}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="kpi-grid live-kpis">
                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>堆内存使用</span>
                    <span className="kpi-icon teal"><MemoryStick size={15} /></span>
                  </div>
                  <div className="kpi-value">
                    {formatMiBValue(latest.heapUsed)}
                    <small>MiB / {formatCapacity(latest.heapCommitted)}</small>
                  </div>
                  <div className="live-meter">
                    <i style={{ width: formatPercentNumber(latest.heapUsed, latest.heapCommitted) + '%' }} />
                  </div>
                  <div className="kpi-foot">
                    占已提交 <b>{formatPercent(latest.heapUsed, latest.heapCommitted)}</b> · Max <b>{formatCapacity(latest.heapMax)}</b>
                  </div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>非堆内存使用</span>
                    <span className="kpi-icon sky"><Layers size={15} /></span>
                  </div>
                  <div className="kpi-value">
                    {formatMiBValue(latest.nonheapUsed)}
                    <small>MiB / {formatCapacity(latest.nonheapCommitted)}</small>
                  </div>
                  <div className="live-meter is-sky">
                    <i style={{ width: formatPercentNumber(latest.nonheapUsed, latest.nonheapCommitted) + '%' }} />
                  </div>
                  <div className="kpi-foot">
                    占已提交 <b>{formatPercent(latest.nonheapUsed, latest.nonheapCommitted)}</b> · Max <b>{formatCapacity(latest.nonheapMax)}</b>
                  </div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>活跃线程</span>
                    <span className="kpi-icon violet"><Cpu size={15} /></span>
                  </div>
                  <div className="kpi-value">
                    {latest.threadCount}
                    <small>线程</small>
                  </div>
                  <div className="kpi-foot">
                    RUNNABLE <b>{latest.runnableCount}</b> · 守护线程 <b>{latest.daemonCount}</b> · 其他 <b>{Math.max(0, latest.threadCount - latest.runnableCount)}</b>
                  </div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>GC 累计耗时</span>
                    <span className="kpi-icon amber"><Timer size={15} /></span>
                  </div>
                  <div className="kpi-value">
                    {latest.gcTimeTotal}
                    <small>ms</small>
                  </div>
                  <div className="kpi-foot">
                    <div>累计 GC <b>{latest.gcCountTotal}</b> 次 · 较上次 <b>+{deltas.gcCount}</b> 次 / <b>+{deltas.gcTime}</b> ms</div>
                    <div>平均 GC 耗时 <b>{latest.gcCountTotal > 0 ? (latest.gcTimeTotal / latest.gcCountTotal).toFixed(2) : '—'}</b> ms/次</div>
                  </div>
                </div>
              </div>

              <div className="live-grid live-grid-main">
                <section className="card live-card">
                  <div className="live-card-head">
                    <div>
                      <h2>堆内存趋势</h2>
                      <p>MiB · 最近 {formatDurationMs(sampleWindowMs)} / {visibleSamples.length} 个采样点 · 悬停查看历史值{gcMarkers.length > 0 ? ' · 橙色虚线 = 该采样区间检测到 GC' : ''}</p>
                    </div>
                    <div className="chart-legend">
                      <span><i style={{ background: 'var(--chart-heap)' }} />已用 <b>{formatMiB(latest.heapUsed)}</b></span>
                      <span><i className="is-dashed" style={{ background: 'var(--chart-heap-2)' }} />已提交 <b>{formatMiB(latest.heapCommitted)}</b></span>
                      {gcMarkers.length > 0 ? (
                        <span title="采样区间内 GC 累计次数/耗时增加处的竖向虚线标记"><i className="chart-legend-gc" />GC <b>{gcMarkers.length}</b> 个区间</span>
                      ) : null}
                    </div>
                  </div>
                  <TimeSeriesChart
                    timestamps={chartTimestamps}
                    series={heapSeries}
                    markers={gcMarkers}
                    height={320}
                    formatTick={(value) => Math.round(value).toString()}
                    formatValue={(value) => value.toFixed(1) + ' MiB'}
                  />
                </section>

                <section className="card live-card live-pools-card">
                  <div className="live-card-head">
                    <div>
                      <h2>内存池</h2>
                      <p>memoryInfo · {poolView === 'chart' ? '占已提交比例柱状图' : '容量条：已使用 / 已提交 / Max'}</p>
                    </div>
                    <div className="pool-view-toggle" role="group" aria-label="内存池视图切换">
                      <button
                        type="button"
                        className={poolView === 'bars' ? 'is-active' : ''}
                        onClick={() => setPoolView('bars')}
                        aria-pressed={poolView === 'bars'}
                        title="条形进度视图"
                      >
                        条形
                      </button>
                      <button
                        type="button"
                        className={poolView === 'chart' ? 'is-active' : ''}
                        onClick={() => setPoolView('chart')}
                        aria-pressed={poolView === 'chart'}
                        title="柱状图视图"
                      >
                        柱状图
                      </button>
                    </div>
                  </div>
                  {poolView === 'bars' ? (
                    <>
                      <div className="pool-group">
                        <div className="pool-group-title">
                          堆内存池
                          <span className="mono" title="占已提交">{formatPercent(latest.heapUsed, latest.heapCommitted)}</span>
                        </div>
                        {orderedHeapPools.length > 0
                          ? orderedHeapPools.map((pool) => <PoolRow key={pool.name} pool={pool} />)
                          : <div className="pool-more">该 JVM 未返回细分堆池</div>}
                      </div>
                      <div className="pool-group">
                        <div className="pool-group-title">
                          非堆内存池
                          <span className="mono" title="占已提交">{formatPercent(latest.nonheapUsed, latest.nonheapCommitted)}</span>
                        </div>
                        {orderedNonheapPools.slice(0, 8).map((pool) => <PoolRow key={pool.name} pool={pool} compact />)}
                        {orderedNonheapPools.length > 8 ? (
                          <div className="pool-more">另有 {orderedNonheapPools.length - 8} 个非堆区域未展开</div>
                        ) : null}
                        {orderedNonheapPools.length === 0 ? (
                          <div className="pool-more">该 JVM 未返回非堆内存池</div>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <div className="pool-chart" aria-label="内存池占已提交比例柱状图">
                      <PoolBarGroup
                        title="堆内存池"
                        totalLabel={formatPercent(latest.heapUsed, latest.heapCommitted)}
                        pools={orderedHeapPools}
                        kind="heap"
                        empty="该 JVM 未返回细分堆池"
                      />
                      <PoolBarGroup
                        title="非堆内存池"
                        totalLabel={formatPercent(latest.nonheapUsed, latest.nonheapCommitted)}
                        pools={orderedNonheapPools}
                        kind="nonheap"
                        empty="该 JVM 未返回非堆内存池"
                      />
                    </div>
                  )}
                </section>
              </div>

              <div className="live-grid live-grid-two">
                <section className="card live-card">
                  <div className="live-card-head">
                    <div>
                      <h2>线程趋势</h2>
                      <p>活跃线程数与 RUNNABLE 数量</p>
                    </div>
                    <div className="chart-legend">
                      <span><i style={{ background: 'var(--chart-threads)' }} />活跃线程 <b>{latest.threadCount}</b></span>
                      <span><i style={{ background: 'var(--chart-runnable)' }} />RUNNABLE <b>{latest.runnableCount}</b></span>
                    </div>
                  </div>
                  <TimeSeriesChart
                    timestamps={chartTimestamps}
                    series={threadSeries}
                    height={196}
                    formatTick={(value) => Math.round(value).toString()}
                    formatValue={(value) => Math.round(value).toString() + ' 个线程'}
                  />
                </section>

                <section className="card live-card">
                  <div className="live-card-head">
                    <div>
                      <h2>线程状态分布</h2>
                      <p>threads · 共 {latest.threadCount} 个线程</p>
                    </div>
                  </div>
                  <div className="state-bar" aria-label="线程状态分布">
                    {stateKeys.map((key) => {
                      const meta = threadStateMeta(key);
                      const count = latest.threadStates[key] ?? 0;
                      return (
                        <span
                          key={key}
                          className={'state-seg ' + meta.cls}
                          style={{ width: ((count / Math.max(1, latest.threadCount)) * 100).toFixed(2) + '%' }}
                          title={key + ' · ' + count + ' 个线程'}
                        />
                      );
                    })}
                  </div>
                  <div className="state-legend">
                    {stateKeys.map((key) => {
                      const meta = threadStateMeta(key);
                      const count = latest.threadStates[key] ?? 0;
                      return (
                        <div className="state-row" key={key}>
                          <span className={'state-dot ' + meta.cls} />
                          <span className="state-name">{meta.label} <code>{key}</code></span>
                          <span className="state-count mono">{count}</span>
                          <span className="state-pct mono">{formatPercent(count, latest.threadCount, 0)}</span>
                        </div>
                      );
                    })}
                    {stateKeys.length === 0 ? <div className="muted small">dashboard 未返回线程列表</div> : null}
                  </div>
                  <div className="state-summary">
                    <div><span>守护线程</span><b className="mono">{latest.daemonCount}</b></div>
                    <div><span>非守护线程</span><b className="mono">{Math.max(0, latest.threadCount - latest.daemonCount)}</b></div>
                    <div><span>采样峰值</span><b className="mono">{peakThreads}</b></div>
                  </div>
                </section>
              </div>

              <section className="card live-card">
                <div className="live-card-head">
                  <div>
                    <h2>线程状态趋势</h2>
                    <p>堆叠展示所选时间范围内各线程状态的数量变化</p>
                  </div>
                  <div className="chart-legend">
                    {trendStateKeys.map((state) => {
                      const meta = threadStateMeta(state);
                      return (
                        <span key={state}>
                          <i style={{ background: 'var(--' + meta.cls + ')' }} />
                          {meta.label} <b>{latest.threadStates[state] ?? 0}</b>
                        </span>
                      );
                    })}
                  </div>
                </div>
                {trendStateKeys.length > 0 ? (
                  <TimeSeriesChart
                    timestamps={chartTimestamps}
                    series={threadStateSeries}
                    height={220}
                    formatTick={(value) => Math.round(value).toString()}
                    formatValue={(value) => Math.round(value).toString() + ' 个线程'}
                  />
                ) : (
                  <div className="chart-empty" style={{ height: 220 }}>dashboard 未返回线程状态数据</div>
                )}
              </section>

              <div className="live-grid live-grid-bottom">
                <section className="card live-card">
                  <div className="live-card-head">
                    <div>
                      <h2>最忙线程</h2>
                      <p>按 CPU 采样占用排序，并列时按累计 CPU 排序</p>
                    </div>
                    <span className="live-mini-tag">Top {topThreads.length}</span>
                  </div>
                  <div className="thread-table-wrap">
                    <table className="live-thread-table">
                      <thead>
                        <tr>
                          <th>线程</th>
                          <th>状态</th>
                          <th className="num">CPU</th>
                          <th className="num">CPU 累计</th>
                          <th>分组</th>
                          <th>守护</th>
                        </tr>
                      </thead>
                      <tbody>
                        {topThreads.map((thread, index) => {
                          const meta = threadStateMeta(thread.state);
                          return (
                            <tr key={(thread.id ?? 't') + ':' + thread.name + ':' + index}>
                              <td>
                                <div className="thread-cell">
                                  <span className="thread-name mono" title={thread.name}>{thread.name}</span>
                                  {thread.id != null ? <span className="thread-id mono">#{thread.id}</span> : null}
                                </div>
                              </td>
                              <td><span className={'state-pill ' + meta.cls} title={thread.state}>{meta.label}</span></td>
                              <td className="num mono">{thread.cpu.toFixed(1)}%</td>
                              <td className="num mono">{formatDurationMs(thread.time)}</td>
                              <td className="muted">{thread.group ?? '—'}</td>
                              <td>{thread.daemon ? '是' : '否'}</td>
                            </tr>
                          );
                        })}
                        {topThreads.length === 0 ? (
                          <tr><td colSpan={6} className="muted">dashboard 未返回线程列表</td></tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </section>

                <div className="live-side-stack">
                  <section className="card live-card">
                    <div className="live-card-head">
                      <div>
                        <h2>GC 收集器</h2>
                        <p>gcInfos · 累计次数 / 耗时（ms）</p>
                      </div>
                    </div>
                    <div className="gc-list">
                      {latest.gc.length > 0 ? latest.gc.map((gc) => (
                        <div className="gc-row" key={gc.name}>
                          <span className="gc-name">{formatGcName(gc.name)}</span>
                          <span className="gc-values">
                            <b className="mono">{gc.count}</b> 次
                            <b className="mono">{gc.time}</b> ms
                          </span>
                        </div>
                      )) : <div className="pool-more">该 JVM 未返回 GC 信息</div>}
                    </div>
                  </section>

                  <section className="card live-card">
                    <div className="live-card-head">
                      <div>
                        <h2>运行时信息</h2>
                        <p>runtimeInfo</p>
                      </div>
                    </div>
                    <dl className="runtime-list">
                      <div><dt>Java 版本</dt><dd className="mono">{latest.runtime.javaVersion ?? '—'}</dd></div>
                      <div><dt>操作系统</dt><dd>{(latest.runtime.osName ?? '—') + (latest.runtime.osVersion ? ' · ' + latest.runtime.osVersion : '')}</dd></div>
                      <div><dt>CPU 核数</dt><dd className="mono">{latest.runtime.processors ?? '—'}</dd></div>
                      <div><dt>运行时长</dt><dd className="mono">{formatUptime(latest.runtime.uptime)}</dd></div>
                      <div>
                        <dt>系统负载</dt>
                        <dd className="mono">
                          {latest.runtime.systemLoadAverage != null && latest.runtime.systemLoadAverage >= 0
                            ? latest.runtime.systemLoadAverage.toFixed(2)
                            : 'N/A（该平台未提供）'}
                        </dd>
                      </div>
                      <div>
                        <dt>Java Home</dt>
                        <dd className="mono runtime-path" title={latest.runtime.javaHome ?? ''}>{latest.runtime.javaHome ?? '—'}</dd>
                      </div>
                    </dl>
                  </section>
                </div>
              </div>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function formatPercentNumber(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, (part / whole) * 100));
}
