import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Cpu, HardDrive, Layers, MemoryStick, Play, RefreshCw, Settings2, Timer } from 'lucide-react';
import { asyncExec, arthasExec, closeSession, errorMessage, initSession, interruptJob, pullResults } from '../lib/arthas';
import { buildHeapdumpCommand, buildMemoryCommand, buildThreadCommand, buildVmoptionCommand, execStatusError, readHeapdump, readMemory, readThreads, readVmOptions, type HeapdumpResult, type MemorySnapshot, type ThreadInfo, type VmOptionInfo } from '../lib/p3';
import { formatMsNumber } from '../lib/format';
import { useConnection } from '../state/ConnectionContext';
import { useTasks } from '../state/TaskContext';
import { formatCapacity, formatMiB, formatMiBValue, formatPoolName, threadStateMeta } from '../lib/format';

type RuntimeTab = 'threads' | 'memory' | 'vmoptions';

const EXAMPLE_FILE = 'arthas-output/heapdump-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.hprof';

export default function RuntimePage() {
  const { connection } = useConnection();
  const { startTask } = useTasks();
  const [tab, setTab] = useState<RuntimeTab>('threads');
  const connected = connection.status === 'connected';

  const [threadN, setThreadN] = useState('10');
  const [threadState, setThreadState] = useState('');
  const [threadBlocked, setThreadBlocked] = useState(false);
  const [threadAll, setThreadAll] = useState(false);
  const [threadId, setThreadId] = useState('');
  const [threads, setThreads] = useState<ThreadInfo[]>([]);
  const [threadMsg, setThreadMsg] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadFilter, setThreadFilter] = useState('');
  const [threadDetail, setThreadDetail] = useState<ThreadInfo | null>(null);

  const [memory, setMemory] = useState<MemorySnapshot | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [live, setLive] = useState(false);
  const [heapFile, setHeapFile] = useState(EXAMPLE_FILE);
  const [heapBusy, setHeapBusy] = useState(false);
  const [heapResult, setHeapResult] = useState<HeapdumpResult | null>(null);
  const [heapError, setHeapError] = useState<string | null>(null);
  const [heapElapsed, setHeapElapsed] = useState<number | null>(null);

  const [options, setOptions] = useState<VmOptionInfo[]>([]);
  const [optionFilter, setOptionFilter] = useState('');
  const [optionError, setOptionError] = useState<string | null>(null);
  const [optionLoading, setOptionLoading] = useState(false);
  const [optionEdit, setOptionEdit] = useState<{ name: string; current: string; next: string } | null>(null);
  const [optionSaveError, setOptionSaveError] = useState<string | null>(null);
  const [optionMessage, setOptionMessage] = useState<string | null>(null);

  const threadCmd = useMemo(() => buildThreadCommand({ n: threadN, id: threadId, state: threadState, blocked: threadBlocked, showAll: threadAll, intervalMs: '' }), [threadN, threadId, threadState, threadBlocked, threadAll]);
  const filteredThreads = useMemo(() => {
    const kw = threadFilter.trim().toLowerCase();
    if (!kw) return threads;
    return threads.filter((t) => t.name.toLowerCase().includes(kw) || t.state.toLowerCase().includes(kw) || (t.id != null && String(t.id).includes(kw)));
  }, [threads, threadFilter]);
  const filteredOptions = useMemo(() => {
    const kw = optionFilter.trim().toLowerCase();
    if (!kw) return options;
    return options.filter((o) => o.name.toLowerCase().includes(kw) || o.value.toLowerCase().includes(kw));
  }, [options, optionFilter]);
  const stateCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of threads) counts[t.state] = (counts[t.state] ?? 0) + 1;
    return counts;
  }, [threads]);

  const runThread = async () => {
    setThreadError(null);
    if (!connected) { setThreadError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setThreadLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, threadCmd, 15000);
      const err = execStatusError(outcome.results);
      if (err) { setThreadError(err); setThreads([]); }
      else {
        const list = readThreads(outcome.results);
        setThreads(list);
        setThreadMsg('返回 ' + list.length + ' 个线程（等效命令：' + threadCmd + '）');
        if (threadDetail) {
          const updated = list.find((t) => t.id === threadDetail.id);
          if (updated) setThreadDetail(updated);
        }
      }
    } catch (e) { setThreadError(errorMessage(e)); }
    finally { setThreadLoading(false); }
  };

  const runMemory = async () => {
    setMemoryError(null);
    if (!connected) { setMemoryError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setMemoryLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildMemoryCommand(), 15000);
      const err = execStatusError(outcome.results);
      if (err) { setMemoryError(err); setMemory(null); }
      else setMemory(readMemory(outcome.results));
    } catch (e) { setMemoryError(errorMessage(e)); }
    finally { setMemoryLoading(false); }
  };

  const runHeapdump = async () => {
    setHeapError(null);
    setHeapResult(null);
    if (!connected) { setHeapError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    const command = buildHeapdumpCommand(live, heapFile);
    setHeapBusy(true);
    const started = Date.now();
    let sessionId: string | null = null;
    try {
      const session = await initSession(connection.baseUrl);
      sessionId = session.sessionId;
      await asyncExec(connection.baseUrl, sessionId, command);
      let result: HeapdumpResult | null = null;
      let errorText: string | null = null;
      while (Date.now() - started < 90000) {
        const pull = await pullResults(connection.baseUrl, sessionId, session.consumerId, 4000);
        const status = pull.results.find((r) => r.type === 'status');
        const hd = readHeapdump(pull.results);
        if (hd) result = hd;
        if (status) {
          if (status.statusCode && status.statusCode !== 0) errorText = typeof status.message === 'string' ? status.message.replace(/\u001b\[[0-9;]*m/g, '') : '状态码 ' + status.statusCode;
          break;
        }
      }
      await interruptJob(connection.baseUrl, sessionId).catch(() => undefined);
      await closeSession(connection.baseUrl, sessionId).catch(() => undefined);
      setHeapElapsed(Date.now() - started);
      if (errorText) setHeapError(errorText);
      else if (result) setHeapResult(result);
      else setHeapError('heapdump 在 90 秒内没有返回 dumpFile 事件；请在终端查看完整输出或检查服务端日志。');
    } catch (e) {
      if (sessionId) { await closeSession(connection.baseUrl, sessionId).catch(() => undefined); }
      setHeapError(errorMessage(e));
    }
    finally { setHeapBusy(false); }
  };

  const runOptions = async () => {
    setOptionError(null);
    if (!connected) { setOptionError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setOptionLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildVmoptionCommand(), 15000);
      const err = execStatusError(outcome.results);
      if (err) { setOptionError(err); setOptions([]); }
      else setOptions(readVmOptions(outcome.results));
    } catch (e) { setOptionError(errorMessage(e)); }
    finally { setOptionLoading(false); }
  };

  const saveOption = async () => {
    if (!optionEdit) return;
    setOptionSaveError(null);
    setOptionMessage(null);
    setOptionLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildVmoptionCommand(optionEdit.name, optionEdit.next.trim()), 15000);
      const err = execStatusError(outcome.results);
      if (err) { setOptionSaveError(err); return; }
      setOptionMessage('已执行 vmoption ' + optionEdit.name + ' ' + optionEdit.next.trim() + '；列表已刷新。');
      setOptionEdit(null);
      await runOptions();
    } catch (e) { setOptionSaveError(errorMessage(e)); }
    finally { setOptionLoading(false); }
  };

  const startLiveThread = () => {
    startTask({ kind: 'thread', title: 'thread' + (threadId ? ' ' + threadId : threadN ? ' -n ' + threadN : ''), command: threadCmd, page: 'runtime', ttlSeconds: 300 });
  };

  const heapPoolsOrdered = useMemo(() => {
    if (!memory) return [];
    const rank = (name: string): number => {
      const l = name.toLowerCase();
      if (l === 'heap') return 0;
      if (l.includes('eden')) return 1;
      if (l.includes('survivor')) return 2;
      if (l.includes('old') || l.includes('tenured')) return 3;
      return 4;
    };
    return [...memory.heap].sort((a, b) => rank(a.name) - rank(b.name));
  }, [memory]);
  const nonheapOrdered = useMemo(() => {
    if (!memory) return [];
    const rank = (name: string): number => {
      const l = name.toLowerCase();
      if (l === 'nonheap') return 0;
      if (l.includes('metaspace')) return 1;
      if (l.includes('compressed') || l.includes('class space')) return 2;
      if (l.includes('code')) return 3;
      return 4;
    };
    return [...memory.nonheap].sort((a, b) => rank(a.name) - rank(b.name));
  }, [memory]);

  useEffect(() => {
    if (!connected) return;
    if (tab === 'threads' && threads.length === 0 && !threadLoading && !threadError) void runThread();
    if (tab === 'memory' && !memory && !memoryLoading && !memoryError) void runMemory();
    if (tab === 'vmoptions' && options.length === 0 && !optionLoading && !optionError) void runOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, connected]);

  return (
    <div className="page runtime-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">RUNTIME · 线程 / 内存与堆 / VM 选项</div>
          <h1>线程与内存 <span className="h1-sub">thread · memory · heapdump · vmoption</span></h1>
          <p className="page-lead">线程状态与最忙线程、内存池与堆转储、JVM VM 选项查看与修改；所有数据来自当前 Arthas 连接的真实返回。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="obs-seg runtime-tabs" role="tablist" aria-label="运行时视图">
        <button type="button" role="tab" aria-selected={tab === 'threads'} className={tab === 'threads' ? 'is-active' : ''} onClick={() => setTab('threads')}><Cpu size={13} /> 线程</button>
        <button type="button" role="tab" aria-selected={tab === 'memory'} className={tab === 'memory' ? 'is-active' : ''} onClick={() => setTab('memory')}><MemoryStick size={13} /> 内存与堆</button>
        <button type="button" role="tab" aria-selected={tab === 'vmoptions'} className={tab === 'vmoptions' ? 'is-active' : ''} onClick={() => setTab('vmoptions')}><Settings2 size={13} /> VM 选项</button>
      </div>

      {tab === 'threads' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">线程参数</label>
              <input className="obs-input mono p3-small-input" value={threadN} onChange={(e) => { setThreadN(e.target.value); setThreadAll(false); }} placeholder="-n 最忙线程数" aria-label="线程数" />
              <select className="select obs-input p3-small-input" value={threadState} onChange={(e) => setThreadState(e.target.value)} aria-label="线程状态">
                <option value="">全部状态</option><option value="RUNNABLE">RUNNABLE</option><option value="WAITING">WAITING</option><option value="TIMED_WAITING">TIMED_WAITING</option><option value="BLOCKED">BLOCKED</option>
              </select>
              <input className="obs-input mono p3-small-input" value={threadId} onChange={(e) => setThreadId(e.target.value)} placeholder="线程 id（可选）" aria-label="线程 id" />
              <label className={'obs-toggle' + (threadBlocked ? ' is-on' : '')}><input type="checkbox" checked={threadBlocked} onChange={(e) => setThreadBlocked(e.target.checked)} /><span>-b 阻塞检测</span></label>
              <label className={'obs-toggle' + (threadAll ? ' is-on' : '')}><input type="checkbox" checked={threadAll} onChange={(e) => setThreadAll(e.target.checked)} /><span>--all 全部线程</span></label>
              <button type="button" className="btn btn-primary" disabled={threadLoading || !connected} onClick={() => void runThread()}>{threadLoading ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {threadLoading ? '查询中…' : '查询线程'}</button>
              <button type="button" className="btn" disabled={!connected} onClick={startLiveThread} title="通过任务中心启动持续采样（TTL 5 分钟）"><Timer size={14} /> 后台持续采样</button>
            </div>
            <div className="p3-cmd-line"><span>等效命令</span><code className="mono">{threadCmd}</code></div>
          </div>

          {threadError ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {threadError}</div> : null}
          {threadMsg ? <div className="obs-note">{threadMsg}</div> : null}

          {threads.length > 0 ? (
            <>
              <div className="obs-stats-row">
                <div className="obs-stat"><span>返回线程</span><b className="mono">{threads.length}</b></div>
                {Object.entries(stateCounts).slice(0, 4).map(([state, count]) => (
                  <div className="obs-stat" key={state}><span>{threadStateMeta(state).label}</span><b className="mono">{count}</b></div>
                ))}
                <div className="obs-export"><input className="obs-input mono p3-search" value={threadFilter} onChange={(e) => setThreadFilter(e.target.value)} placeholder="按线程名/状态筛选" aria-label="筛选线程" /></div>
              </div>

              <div className="runtime-split">
                <section className="card classes-list-card runtime-thread-list">
                  <div className="classes-list-head"><h3><Cpu size={15} /> 线程列表</h3><span className="mono">{filteredThreads.length} / {threads.length}</span></div>
                  <div className="classes-list runtime-scroll">
                    {filteredThreads.map((t, i) => {
                      const meta = threadStateMeta(t.state);
                      return (
                        <button type="button" key={(t.id ?? 'x') + ':' + i} className={'classes-item' + (threadDetail && threadDetail.id === t.id && threadDetail.name === t.name ? ' is-active' : '')} onClick={() => setThreadDetail(t)}>
                          <span className="classes-item-name mono">{t.name}{t.id != null ? ' #' + t.id : ''}</span>
                          <span className="classes-item-meta">
                            <span className={'state-pill ' + meta.cls}>{meta.label}</span>
                            {t.cpu > 0 ? <span className="classes-cl mono">CPU {t.cpu.toFixed(1)}%</span> : null}
                            {t.daemon ? <span className="classes-cl mono">daemon</span> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="card runtime-thread-detail">
                  {threadDetail ? (
                    <>
                      <div className="classes-detail-head">
                        <div>
                          <div className="classes-detail-title mono">{threadDetail.name}{threadDetail.id != null ? ' #' + threadDetail.id : ''}</div>
                          <div className="classes-detail-meta mono">状态 {threadDetail.state} · CPU {threadDetail.cpu.toFixed(1)}% · 累计 {formatMsNumber(threadDetail.time)} · 分组 {threadDetail.group || '—'}</div>
                        </div>
                        <div className="runtime-thread-badges">
                          <span className={'state-pill ' + threadStateMeta(threadDetail.state).cls}><span>{threadStateMeta(threadDetail.state).label}</span></span>
                          {threadDetail.daemon ? <span className="obs-ap">daemon</span> : null}
                          {threadDetail.inNative ? <span className="obs-ap">in native</span> : null}
                          {threadDetail.interrupted ? <span className="obs-ap is-exception">interrupted</span> : null}
                          {threadDetail.lockName ? <span className="obs-ap">lock {threadDetail.lockName}</span> : null}
                        </div>
                      </div>
                      <div className="obs-note mono">blocked {threadDetail.blockedCount} · waited {threadDetail.waitedCount} · priority {threadDetail.priority ?? '—'}</div>
                      <div className="obs-detail-label">调用栈 <span>{threadDetail.stackTrace.length} 帧 · 应用帧高亮</span></div>
                      <div className="classes-table-wrap runtime-frames">
                        <table className="classes-table">
                          <tbody>
                            {threadDetail.stackTrace.length === 0 ? <tr><td className="obs-note">该线程没有返回调用栈。</td></tr> : null}
                            {threadDetail.stackTrace.map((f, i) => {
                              const app = !/^(java\.|javax\.|jdk\.|sun\.|com\.sun\.|com\.taobao\.arthas\.|com\.alibaba\.arthas\.)/.test(f.className);
                              return (
                                <tr key={i} className={app ? 'is-app-frame' : ''}>
                                  <td className="mono"><span className="muted">at</span> {f.className}.{f.methodName}</td>
                                  <td className="mono muted">{f.fileName || 'Unknown Source'}{f.lineNumber >= 0 ? ':' + f.lineNumber : ''}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="classes-empty"><div className="jvm-empty-icon"><Cpu size={20} /></div><h3>选择左侧线程查看调用栈</h3><p>点击任意线程行查看状态、锁信息、CPU 累计与完整调用栈；应用帧会高亮显示。</p></div>
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="card obs-empty">
              <div className="obs-empty-icon"><Cpu size={22} /></div>
              <h3>{threadLoading ? '正在查询线程…' : '查询线程信息'}</h3>
              <p>默认执行 thread -n 10 查看最忙线程；支持 --state、-b 阻塞检测、--all 全部线程与指定线程 id。</p>
            </div>
          )}
        </>
      ) : null}

      {tab === 'memory' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">内存与堆</label>
              <button type="button" className="btn btn-primary" disabled={memoryLoading || !connected} onClick={() => void runMemory()}>{memoryLoading ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {memoryLoading ? '读取中…' : '刷新内存池'}</button>
              <span className="obs-note mono">等效命令：{buildMemoryCommand()}</span>
            </div>
          </div>
          {memoryError ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {memoryError}</div> : null}
          {memory ? (
            <>
              <div className="runtime-pool-grid">
                <section className="card obs-card">
                  <div className="obs-card-head"><h3><MemoryStick size={15} /> 堆内存池</h3><span className="mono">used / committed / max</span></div>
                  {heapPoolsOrdered.map((pool) => {
                    const pct = pool.total > 0 ? Math.min(100, (pool.used / pool.total) * 100) : 0;
                    return (
                      <div className="runtime-pool-row" key={pool.name}>
                        <div className="runtime-pool-top"><span>{formatPoolName(pool.name)}</span><span className="mono">{formatMiB(pool.used)} / {formatMiB(pool.total)}{pool.max ? ' / ' + formatCapacity(pool.max) : ''}</span></div>
                        <div className="pool-bar"><i style={{ width: pct.toFixed(1) + '%' }} /></div>
                        <div className="runtime-pool-sub">使用率 {pct.toFixed(1)}%{pool.max ? ' · 上限 ' + formatCapacity(pool.max) : ''}</div>
                      </div>
                    );
                  })}
                </section>
                <section className="card obs-card">
                  <div className="obs-card-head"><h3><Layers size={15} /> 非堆内存池</h3><span className="mono">used / committed / max</span></div>
                  {nonheapOrdered.map((pool) => {
                    const pct = pool.total > 0 ? Math.min(100, (pool.used / pool.total) * 100) : 0;
                    return (
                      <div className="runtime-pool-row" key={pool.name}>
                        <div className="runtime-pool-top"><span>{formatPoolName(pool.name)}</span><span className="mono">{formatMiB(pool.used)} / {formatMiB(pool.total)}{pool.max ? ' / ' + formatCapacity(pool.max) : ''}</span></div>
                        <div className="pool-bar"><i style={{ width: pct.toFixed(1) + '%' }} /></div>
                        <div className="runtime-pool-sub">使用率 {pct.toFixed(1)}%{pool.max ? ' · 上限 ' + formatCapacity(pool.max) : ''}</div>
                      </div>
                    );
                  })}
                </section>
              </div>

              <section className="card obs-card runtime-heapdump-card">
                <div className="obs-card-head"><h3><HardDrive size={15} /> 堆转储 heapdump</h3><span className="mono">重型操作 · 可能触发 STW 并占用磁盘</span></div>
                <div className="runtime-heapdump-row">
                  <label className={'obs-toggle' + (live ? ' is-on' : '')}><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /><span>--live 只转储存活对象</span></label>
                  <input className="obs-input mono runtime-heapdump-file" value={heapFile} onChange={(e) => setHeapFile(e.target.value)} placeholder="输出路径（默认 arthas-output/heapdump-*.hprof）" aria-label="堆转储输出路径" />
                  <button type="button" className="btn btn-primary" disabled={heapBusy || !connected} onClick={() => void runHeapdump()}>{heapBusy ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {heapBusy ? '转储中（最多 90s）…' : '执行堆转储'}</button>
                </div>
                <div className="obs-note mono">等效命令：{buildHeapdumpCommand(live, heapFile)} · 目标 JVM 需可写该路径；相对路径位于目标进程工作目录下的 arthas-output/。</div>
                {heapError ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {heapError}</div> : null}
                {heapResult ? (
                  <div className="runtime-heapdump-result" role="status">
                    <div><b>堆转储已生成</b><span className="mono">{heapResult.dumpFile}{heapResult.live ? ' · --live' : ''}{heapElapsed != null ? ' · 耗时 ' + (heapElapsed / 1000).toFixed(1) + 's' : ''}</span></div>
                    <div className="obs-note">文件位于目标 JVM 的工作目录或绝对路径；可通过 Arthas HTTP 静态目录（若位于 arthas-output）或用操作系统工具移动到本地分析（MAT / JProfiler / VisualVM）。</div>
                  </div>
                ) : null}
              </section>
            </>
          ) : (
            <div className="card obs-empty"><div className="obs-empty-icon"><MemoryStick size={22} /></div><h3>{memoryLoading ? '正在读取内存池…' : '读取内存池'}</h3><p>点击“刷新内存池”执行 memory，查看各池 used/committed/max 与堆转储入口。</p></div>
          )}
        </>
      ) : null}

      {tab === 'vmoptions' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">JVM 选项</label>
              <input className="obs-input mono p3-search" value={optionFilter} onChange={(e) => setOptionFilter(e.target.value)} placeholder="按名称/值筛选（如 HeapDump）" aria-label="筛选 VM 选项" />
              <button type="button" className="btn btn-primary" disabled={optionLoading || !connected} onClick={() => void runOptions()}>{optionLoading ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {optionLoading ? '读取中…' : '刷新选项'}</button>
              <span className="obs-note mono">等效命令：{buildVmoptionCommand()}</span>
            </div>
          </div>
          {optionError ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {optionError}</div> : null}
          {optionMessage ? <div className="obs-banner" role="status">{optionMessage}</div> : null}
          {optionEdit ? (
            <section className="card obs-confirm runtime-option-confirm" role="dialog" aria-label="确认修改 VM 选项">
              <h3><AlertTriangle size={16} /> 确认修改 VM 选项 {optionEdit.name}</h3>
              <p>旧值：<code className="mono">{optionEdit.current || '（空）'}</code> → 新值：<code className="mono">{optionEdit.next || '（空）'}</code>。等效命令：<code>vmoption {optionEdit.name} {optionEdit.next}</code></p>
              <div className="obs-note">修改 VM 选项会立即影响目标 JVM 运行行为（多数选项影响性能或诊断行为，少数需重启才生效）；不可写选项或错误的取值会被 Arthas 拒绝。</div>
              <div className="runtime-option-edit-row">
                <input className="obs-input mono" value={optionEdit.next} onChange={(e) => setOptionEdit({ ...optionEdit, next: e.target.value })} placeholder="新值（boolean 为 true/false）" aria-label="新值" />
                <button type="button" className="btn btn-sm" onClick={() => { setOptionEdit(null); setOptionSaveError(null); }}>取消</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={optionLoading} onClick={() => void saveOption()}>{optionLoading ? '保存中…' : '确认修改'}</button>
              </div>
              {optionSaveError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {optionSaveError}</div> : null}
            </section>
          ) : null}
          {options.length > 0 ? (
            <div className="card classes-table-wrap runtime-options-table">
              <table className="classes-table">
                <thead><tr><th>名称</th><th>当前值</th><th>来源</th><th>可写</th><th>操作</th></tr></thead>
                <tbody>
                  {filteredOptions.map((opt) => (
                    <tr key={opt.name}>
                      <td className="mono">{opt.name}</td>
                      <td className="mono"><span className="runtime-opt-value">{opt.value === '' ? '（空）' : opt.value}</span></td>
                      <td className="mono muted">{opt.origin || '—'}</td>
                      <td>{opt.writeable ? <span className="obs-ap">writeable</span> : <span className="tt-flag">只读</span>}</td>
                      <td>{opt.writeable ? <button type="button" className="btn btn-sm" onClick={() => { setOptionEdit({ name: opt.name, current: opt.value, next: opt.value === 'true' ? 'false' : opt.value === 'false' ? 'true' : opt.value }); setOptionSaveError(null); setOptionMessage(null); }}>修改</button> : <span className="muted small">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card obs-empty"><div className="obs-empty-icon"><Settings2 size={22} /></div><h3>{optionLoading ? '正在读取 VM 选项…' : '读取 VM 选项'}</h3><p>点击“刷新选项”执行 vmoption，查看当前 JVM 的所有可配置项与来源。</p></div>
          )}
        </>
      ) : null}
    </div>
  );
}
