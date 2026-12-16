import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Activity, AlertTriangle, ChevronDown, Download, Play } from 'lucide-react';
import ObjectTreeViewer from '../components/ObjectTreeViewer';
import StreamToolbar from '../components/StreamToolbar';
import { useConnection } from '../state/ConnectionContext';
import { useTasks, type ObsTask } from '../state/TaskContext';
import {
  buildWatchCommand,
  defaultWatchForm,
  downloadText,
  durationStats,
  parseOgnlValue,
  readWatchHits,
  toCsv,
  type WatchForm
} from '../lib/observation';
import { formatMsNumber, formatNanos } from '../lib/format';

const EXAMPLE_CLASS = 'com.acme.demo.OrderService';
const EXAMPLE_METHOD = 'createOrder';

interface WatchPageProps {
  active: boolean;
}

export default function WatchPage({ active }: WatchPageProps) {
  const { connection } = useConnection();
  const { tasks, startTask, stopTask, clearTask } = useTasks();
  const [form, setForm] = useState<WatchForm>(() => ({ ...defaultWatchForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }));
  const [taskId, setTaskId] = useState<number | null>(null);
  const [selectedHit, setSelectedHit] = useState<number | null>(null);
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [minCost, setMinCost] = useState('');
  const [keyword, setKeyword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(0);
  const selectedHitRef = useRef<number | null>(null);

  selectedHitRef.current = selectedHit;

  const watchTasks = useMemo(() => tasks.filter((t) => t.kind === 'watch'), [tasks]);
  const task: ObsTask | null = taskId != null ? tasks.find((t) => t.id === taskId) ?? null : null;
  const command = useMemo(() => buildWatchCommand(form), [form]);
  const hits = useMemo(() => (task ? readWatchHits(task.events) : []), [task]);
  const connected = connection.status === 'connected';

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNowTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  // Auto-select newest task of this kind when returning and nothing selected.
  useEffect(() => {
    if (taskId != null && tasks.some((t) => t.id === taskId)) return;
    if (watchTasks.length > 0) setTaskId(watchTasks[watchTasks.length - 1].id);
    else if (taskId != null && !tasks.some((t) => t.id === taskId)) setTaskId(null);
  }, [tasks, taskId, watchTasks]);

  useEffect(() => {
    if (hits.length > 0 && (selectedHit == null || selectedHit > hits.length)) {
      setSelectedHit(hits[hits.length - 1].index);
    }
  }, [hits, selectedHit]);

  const filteredHits = useMemo(() => {
    const min = minCost.trim() === '' ? null : Number(minCost);
    const kw = keyword.trim().toLowerCase();
    return hits.filter((hit) => {
      if (onlyExceptions && !hit.isException) return false;
      if (min != null && Number.isFinite(min) && hit.cost < min) return false;
      if (kw && !hit.value.toLowerCase().includes(kw) && !hit.accessPoint.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [hits, onlyExceptions, minCost, keyword]);

  const stats = useMemo(() => durationStats(hits.map((h) => h.cost)), [hits]);
  const exceptionCount = useMemo(() => hits.filter((h) => h.isException).length, [hits]);
  const selected = useMemo(() => hits.find((h) => h.index === selectedHit) ?? null, [hits, selectedHit]);
  const selectedTree = useMemo(() => (selected ? parseOgnlValue(selected.value) : null), [selected]);

  useEffect(() => {
    if (selectedHitRef.current == null && hits.length > 0) setSelectedHit(hits[hits.length - 1].index);
  }, [hits]);

  const setField = <K extends keyof WatchForm>(key: K, value: WatchForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormError(null);
  };

  const start = (event: FormEvent) => {
    event.preventDefault();
    if (!form.className.trim()) { setFormError('请填写类名，例如 com.acme.demo.OrderService。'); return; }
    if (!form.methodName.trim()) { setFormError('请填写方法名，例如 createOrder。'); return; }
    if (!form.express.trim()) { setFormError('请填写观察表达式，例如 {params, returnObj, throwExp}。'); return; }
    if (!form.before && !form.exception && !form.success && !form.finish) {
      setFormError('至少选择一个事件点（-b / -e / -s / -f）。'); return;
    }
    if (!connected) { setFormError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    const id = startTask({
      kind: 'watch',
      title: 'watch ' + form.className.trim() + '.' + form.methodName.trim(),
      command,
      page: 'watch',
      ttlSeconds: form.limit.trim() ? null : 300
    });
    setTaskId(id);
    setSelectedHit(null);
    setOnlyExceptions(false);
    setMinCost('');
    setKeyword('');
  };

  const stop = () => { if (task) void stopTask(task.id); };
  const clearView = () => {
    if (task) clearTask(task.id);
    setTaskId(null);
    setSelectedHit(null);
    setFormError(null);
  };

  const copyValue = (text: string, key: number) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedId(key);
        window.setTimeout(() => setCopiedId((c) => (c === key ? null : c)), 1200);
      }).catch(() => undefined);
    }
  };

  const exportJson = () => {
    if (!task) return;
    downloadText('watch-' + task.id + '.json', JSON.stringify({ command: task.command, exportedAt: new Date().toISOString(), hits: filteredHits, events: task.events }, null, 2));
  };
  const exportCsv = () => {
    if (!task) return;
    const rows = [['index', 'timestamp', 'accessPoint', 'costMs', 'className', 'methodName', 'value']].concat(
      filteredHits.map((h) => [String(h.index), h.timestamp, h.accessPoint, h.cost.toFixed(4), h.className, h.methodName, h.value])
    );
    downloadText('watch-' + task.id + '.csv', toCsv(rows), 'text/csv');
  };

  const running = Boolean(task && (task.status === 'starting' || task.status === 'running'));
  const maxHist = stats.histogram.reduce((m, b) => Math.max(m, b.count), 1);

  return (
    <div className="page watch-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">WATCH · 方法观测（独立 Arthas 会话）</div>
          <h1>方法观测 <span className="h1-sub">watch · async session</span></h1>
          <p className="page-lead">通过查询构建器生成真实 watch 命令并在独立会话中运行；实时命中流支持对象树、耗时统计、筛选与导出。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}>
            <span className="status-dot" />
            {connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}
          </span>
        </div>
      </div>

      <div className="obs-layout">
        <form className="card obs-form" onSubmit={start}>
          <div className="obs-form-head">
            <h2><Activity size={15} /> 查询构建器</h2>
            <span className="obs-form-phase">watch</span>
          </div>

          <div className="obs-field-grid">
            <label className="obs-field">
              <span>类名 <i>className</i></span>
              <input type="text" className="obs-input mono" value={form.className} onChange={(e) => setField('className', e.target.value)} placeholder="com.example.Service" spellCheck={false} />
            </label>
            <label className="obs-field">
              <span>方法名 <i>methodName</i></span>
              <input type="text" className="obs-input mono" value={form.methodName} onChange={(e) => setField('methodName', e.target.value)} placeholder="method" spellCheck={false} />
            </label>
          </div>

          <label className="obs-field">
            <span>条件表达式 <i>condition（可选，OGNL）</i></span>
            <input type="text" className="obs-input mono" value={form.condition} onChange={(e) => setField('condition', e.target.value)} placeholder="params[0].quantity > 1" spellCheck={false} />
          </label>

          <label className="obs-field">
            <span>观察表达式 <i>express</i></span>
            <input type="text" className="obs-input mono" value={form.express} onChange={(e) => setField('express', e.target.value)} placeholder="{params, returnObj, throwExp}" spellCheck={false} />
          </label>
          <div className="obs-var-chips">
            {['params', 'returnObj', 'throwExp', 'target', 'clazz', 'method', 'loader', '#cost'].map((v) => (
              <button type="button" key={v} className="obs-chip mono" onClick={() => setField('express', form.express.trim() ? form.express + ', ' + v : '{' + v + '}')} title={'追加变量 ' + v}>{v}</button>
            ))}
          </div>

          <div className="obs-field">
            <span>事件点 <i>默认 -f 结束后</i></span>
            <div className="obs-toggle-group">
              <label className={'obs-toggle' + (form.before ? ' is-on' : '')}><input type="checkbox" checked={form.before} onChange={(e) => setField('before', e.target.checked)} /><span>-b 调用前</span></label>
              <label className={'obs-toggle' + (form.exception ? ' is-on' : '')}><input type="checkbox" checked={form.exception} onChange={(e) => setField('exception', e.target.checked)} /><span>-e 异常后</span></label>
              <label className={'obs-toggle' + (form.success ? ' is-on' : '')}><input type="checkbox" checked={form.success} onChange={(e) => setField('success', e.target.checked)} /><span>-s 返回后</span></label>
              <label className={'obs-toggle' + (form.finish ? ' is-on' : '')}><input type="checkbox" checked={form.finish} onChange={(e) => setField('finish', e.target.checked)} /><span>-f 结束后</span></label>
            </div>
          </div>

          <div className="obs-field-grid obs-grid-4">
            <label className="obs-field">
              <span>次数 -n</span>
              <input type="text" className="obs-input mono" value={form.limit} onChange={(e) => setField('limit', e.target.value)} placeholder="20（空=不限）" />
            </label>
            <label className="obs-field">
              <span>展开层级 -x</span>
              <select className="select obs-input" value={form.expand} onChange={(e) => setField('expand', Number(e.target.value))}>
                <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option>
              </select>
            </label>
            <label className="obs-field">
              <span>ClassLoader -c</span>
              <input type="text" className="obs-input mono" value={form.classLoader} onChange={(e) => setField('classLoader', e.target.value)} placeholder="可选 hash" />
            </label>
            <label className="obs-field">
              <span>最大匹配 -m</span>
              <input type="text" className="obs-input mono" value={form.maxMatch} onChange={(e) => setField('maxMatch', e.target.value)} placeholder="可选" />
            </label>
          </div>

          <div className="obs-check-row">
            <label className={'obs-toggle' + (form.regex ? ' is-on' : '')}><input type="checkbox" checked={form.regex} onChange={(e) => setField('regex', e.target.checked)} /><span>-E 正则匹配</span></label>
            <label className={'obs-toggle' + (form.verbose ? ' is-on' : '')}><input type="checkbox" checked={form.verbose} onChange={(e) => setField('verbose', e.target.checked)} /><span>-v 显示详细</span></label>
          </div>

          {!form.limit.trim() ? (
            <div className="obs-warn"><AlertTriangle size={13} /> 未填写 -n：无次数限制，将由桌面端 TTL（5 分钟）自动停止；建议在生产环境保留限额。</div>
          ) : null}
          {formError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {formError}</div> : null}

          <div className="obs-preview">
            <span className="obs-preview-label">等效命令</span>
            <code className="obs-preview-cmd">{command}</code>
          </div>

          <div className="obs-form-actions">
            <button type="submit" className="btn btn-primary" disabled={running}>
              <Play size={14} />
              {running ? '任务运行中…' : '启动 watch'}
            </button>
            <button type="button" className="btn" onClick={() => { setForm({ ...defaultWatchForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }); setFormError(null); }} disabled={running}>
              重置示例
            </button>
          </div>
          {watchTasks.length > 0 ? (
            <div className="obs-task-list">
              <span className="obs-task-list-label">本页任务</span>
              {watchTasks.map((t) => (
                <button type="button" key={t.id} className={'obs-task-item' + (t.id === taskId ? ' is-active' : '')} onClick={() => { setTaskId(t.id); setSelectedHit(null); }}>
                  <span className={'obs-task-dot is-' + t.status} />#{t.id} {t.command.slice(0, 40)}{t.command.length > 40 ? '…' : ''}
                </button>
              ))}
            </div>
          ) : null}
        </form>

        <div className="obs-results">
          <StreamToolbar
            task={task}
            label={task ? 'watch · ' + task.title : '尚未启动 watch 任务'}
            onStop={running ? stop : undefined}
            onClear={!running && task ? clearView : undefined}
            hint={task && hits.length > 0 ? '在左侧命中列表点击任意调用，在下方查看对象树与原始值；事件点 AtExit 通常为毫秒耗时。' : '启动后命中事件会实时追加，列表仅保留最近 2,000 条事件。'}
          />

          {task && task.status === 'error' && task.errorText ? (
            <div className="obs-error large" role="alert"><AlertTriangle size={15} /> {task.errorText}</div>
          ) : null}
          {task && task.stopping ? <div className="obs-warn"><AlertTriangle size={13} /> 正在停止任务并关闭会话…</div> : null}

          {hits.length > 0 ? (
            <>
              <div className="obs-stats-row">
                <div className="obs-stat"><span>命中</span><b className="mono">{hits.length}</b></div>
                <div className="obs-stat"><span>异常</span><b className="mono">{exceptionCount}</b></div>
                <div className="obs-stat"><span>最小</span><b className="mono">{formatMsNumber(stats.min)}</b></div>
                <div className="obs-stat"><span>平均</span><b className="mono">{formatMsNumber(stats.avg)}</b></div>
                <div className="obs-stat"><span>P95</span><b className="mono">{formatMsNumber(stats.p95)}</b></div>
                <div className="obs-stat"><span>最大</span><b className="mono">{formatMsNumber(stats.max)}</b></div>
              </div>

              <section className="card obs-histogram">
                <div className="obs-hist-head"><h3>耗时分布</h3><span className="mono">{stats.count} 次调用</span></div>
                <div className="obs-hist-bars" role="img" aria-label="watch 耗时直方图">
                  {stats.histogram.map((bin, i) => (
                    <div className="obs-hist-col" key={i} title={formatMsNumber(bin.from) + ' – ' + formatMsNumber(bin.to) + ' · ' + bin.count + ' 次'}>
                      <span className="obs-hist-count mono">{bin.count || ''}</span>
                      <div className="obs-hist-track"><i style={{ height: (bin.count / maxHist * 100).toFixed(1) + '%' }} /></div>
                      <span className="obs-hist-x mono">{formatMsNumber(bin.from, 0)}</span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="obs-filter-row">
                <label className={'obs-toggle' + (onlyExceptions ? ' is-on' : '')}><input type="checkbox" checked={onlyExceptions} onChange={(e) => setOnlyExceptions(e.target.checked)} /><span>仅异常</span></label>
                <input type="text" className="obs-input obs-filter-input mono" value={minCost} onChange={(e) => setMinCost(e.target.value)} placeholder="最小耗时 ms" aria-label="最小耗时筛选" />
                <input type="text" className="obs-input obs-filter-input mono" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="关键字筛选" aria-label="关键字筛选" />
                <span className="obs-filter-count">{filteredHits.length} / {hits.length}</span>
                <div className="obs-export">
                  <button type="button" className="btn btn-sm" onClick={exportJson}><Download size={12} /> JSON</button>
                  <button type="button" className="btn btn-sm" onClick={exportCsv}><Download size={12} /> CSV</button>
                </div>
              </div>

              <div className="obs-split">
                <section className="card obs-hit-list">
                  <div className="obs-list-title">实时调用流 <span>{filteredHits.length}</span></div>
                  <div className="obs-hit-scroll">
                    {filteredHits.length === 0 ? <div className="muted small">没有符合筛选条件的命中。</div> : null}
                    {[...filteredHits].reverse().map((hit) => (
                      <button
                        type="button"
                        key={hit.index}
                        className={'obs-hit' + (hit.index === selectedHit ? ' is-active' : '') + (hit.isException ? ' is-exception' : '')}
                        onClick={() => setSelectedHit(hit.index)}
                      >
                        <div className="obs-hit-top">
                          <span className="obs-hit-idx mono">#{hit.index}</span>
                          <span className={'obs-ap' + (hit.isException ? ' is-exception' : '')}>{hit.accessPoint}</span>
                          <span className="obs-hit-cost mono">{formatMsNumber(hit.cost)}</span>
                        </div>
                        <div className="obs-hit-ts mono">{hit.timestamp || '—'}</div>
                        <div className="obs-hit-snippet mono">{hit.value.replace(/\s+/g, ' ').slice(0, 110)}{hit.value.length > 110 ? '…' : ''}</div>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="card obs-detail">
                  {selected ? (
                    <>
                      <div className="obs-detail-head">
                        <div>
                          <div className="obs-detail-title"><span className="obs-hit-idx mono">#{selected.index}</span> <span className={'obs-ap' + (selected.isException ? ' is-exception' : '')}>{selected.accessPoint}</span> <code>{selected.className}.{selected.methodName}</code></div>
                          <div className="obs-detail-meta mono">{selected.timestamp} · 耗时 {formatMsNumber(selected.cost)}{selected.accessPoint === 'AtExceptionExit' && selected.rawCost > 1000000 ? '（原始 ' + formatNanos(selected.rawCost) + '）' : ''}</div>
                        </div>
                        <button type="button" className="btn btn-sm" onClick={() => copyValue(selected.value, selected.index)}>{copiedId === selected.index ? '已复制' : '复制原始值'}</button>
                      </div>
                      {selectedTree ? (
                        <div className="obs-detail-section">
                          <div className="obs-detail-label">对象树 <span>OGNL 文本解析</span></div>
                          <div className="obs-tree-scroll"><ObjectTreeViewer node={selectedTree} defaultDepth={2} /></div>
                        </div>
                      ) : null}
                      <details className="obs-raw">
                        <summary>原始 value 文本</summary>
                        <pre>{selected.value}</pre>
                      </details>
                    </>
                  ) : (
                    <div className="muted small">在左侧命中列表选择一条调用查看对象树。</div>
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="card obs-empty">
              <div className="obs-empty-icon"><Activity size={22} /></div>
              <h3>{task && running ? '正在监听方法调用…' : '配置查询后启动方法观测'}</h3>
              <p>
                {task && running
                  ? '任务已通过 init_session → async_exec → pull_results 建立独立会话，命中后将实时显示。'
                  : '默认示例 com.acme.demo.OrderService.createOrder 来自 P0 演示应用；也可以填写你自己应用中的类与方法。'}
              </p>
            </div>
          )}

          {task ? (
            <details className="obs-raw obs-events-raw">
              <summary>原始事件（{task.events.length} 个事件 · {task.rawCount} 次拉取）</summary>
              <pre>{JSON.stringify(task.events.slice(-60), null, 2)}</pre>
            </details>
          ) : null}
          <span className="hidden-tick" aria-hidden="true">{nowTick}</span>
        </div>
      </div>
    </div>
  );
}

