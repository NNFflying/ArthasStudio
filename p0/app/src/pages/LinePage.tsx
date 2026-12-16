import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Play, RefreshCw, ScanLine, Search } from 'lucide-react';
import ObjectTreeViewer from '../components/ObjectTreeViewer';
import StreamToolbar from '../components/StreamToolbar';
import { arthasExec, errorMessage } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';
import { useTasks, type ObsTask } from '../state/TaskContext';
import type { ArthasEvent } from '../lib/arthas';
import {
  buildLineCommand,
  buildLineListCommand,
  defaultLineForm,
  numValue,
  parseOgnlValue,
  shortClass,
  strValue,
  type LineForm
} from '../lib/observation';
import { formatMsNumber } from '../lib/format';

const EXAMPLE_CLASS = 'com.acme.demo.OrderService';
const EXAMPLE_METHOD = 'createOrder';

interface LineListGroup {
  className: string;
  methodName: string;
  methodDesc: string;
  sourceFile: string;
  lines: number[];
}

interface LineHit {
  index: number;
  threadName: string;
  lineNumber: number | null;
  cost: number | null;
  timestamp: string;
  value: string;
  methodName: string;
  methodDesc: string;
}

function readLineLists(events: ArthasEvent[]): LineListGroup[] {
  const groups: LineListGroup[] = [];
  for (const event of events) {
    if (event.type !== 'line-list') continue;
    const lines = Array.isArray(event.lines) ? (event.lines as unknown[]).map((v) => numValue(v)).filter((v): v is number => v != null) : [];
    groups.push({
      className: strValue(event.className) ?? '',
      methodName: strValue(event.methodName) ?? '',
      methodDesc: strValue(event.methodDesc) ?? '',
      sourceFile: strValue(event.sourceFile) ?? '',
      lines
    });
  }
  return groups;
}

function readLineHits(events: ArthasEvent[]): LineHit[] {
  const hits: LineHit[] = [];
  let index = 0;
  for (const event of events) {
    if (event.type !== 'line') continue;
    index += 1;
    hits.push({
      index,
      threadName: strValue(event.threadName) ?? '(unnamed)',
      lineNumber: numValue(event.lineNumber),
      cost: numValue(event.cost),
      timestamp: strValue(event.ts) ?? '',
      value: strValue(event.value) ?? JSON.stringify(event.value ?? ''),
      methodName: strValue(event.methodName) ?? '',
      methodDesc: strValue(event.methodDesc) ?? ''
    });
  }
  return hits;
}

function lineListOk(outcome: { results: ArthasEvent[] }): { ok: boolean; message: string | null } {
  const status = outcome.results.find((r) => r.type === 'status');
  const code = status && typeof status.statusCode === 'number' ? status.statusCode : null;
  if (code != null && code !== 0) return { ok: false, message: (status && typeof status.message === 'string' && status.message) || '状态码 ' + code };
  const message = outcome.results.find((r) => r.type === 'message' && typeof r.message === 'string' && !r.message.toLowerCase().startsWith('welcome'));
  return { ok: true, message: message && typeof message.message === 'string' ? message.message : null };
}

export default function LinePage() {
  const { connection } = useConnection();
  const { tasks, startTask, stopTask, clearTask } = useTasks();
  const [form, setForm] = useState<LineForm>(() => ({ ...defaultLineForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }));
  const [descFilter, setDescFilter] = useState<string>('');
  const [listGroups, setListGroups] = useState<LineListGroup[]>([]);
  const [listMsg, setListMsg] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [taskId, setTaskId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedHit, setSelectedHit] = useState<number | null>(null);

  const lineTasks = useMemo(() => tasks.filter((t) => t.kind === 'line'), [tasks]);
  const task: ObsTask | null = taskId != null ? tasks.find((t) => t.id === taskId) ?? null : null;
  const connected = connection.status === 'connected';
  const running = Boolean(task && (task.status === 'starting' || task.status === 'running'));

  useEffect(() => {
    if (taskId != null && tasks.some((t) => t.id === taskId)) return;
    if (lineTasks.length > 0) setTaskId(lineTasks[lineTasks.length - 1].id);
    else if (taskId != null) setTaskId(null);
  }, [tasks, taskId, lineTasks]);

  const hits = useMemo(() => (task ? readLineHits(task.events) : []), [task]);
  useEffect(() => { if (hits.length > 0 && selectedHit == null) setSelectedHit(hits[hits.length - 1].index); }, [hits, selectedHit]);

  const selectedGroup = useMemo(() => listGroups.find((g) => g.methodDesc === form.methodDesc) ?? listGroups[0] ?? null, [listGroups, form.methodDesc]);
  const command = useMemo(() => buildLineCommand(form), [form]);
  const selectedHitObj = useMemo(() => hits.find((h) => h.index === selectedHit) ?? null, [hits, selectedHit]);

  // When switching methodDesc group, reset selected lines.
  const chooseGroup = (group: LineListGroup) => {
    setForm((prev) => ({ ...prev, methodDesc: group.methodDesc, lines: [] }));
    setFormError(null);
  };

  const toggleLine = (line: number) => {
    setForm((prev) => ({ ...prev, lines: prev.lines.includes(line) ? prev.lines.filter((l) => l !== line) : [...prev.lines, line].sort((a, b) => a - b) }));
    setFormError(null);
  };

  const discoverLines = async () => {
    setListError(null);
    setListMsg(null);
    if (!form.className.trim() || !form.methodName.trim()) { setListError('请先填写类名与方法名。'); return; }
    if (!connected) { setListError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setListing(true);
    try {
      const cmd = buildLineListCommand(form.className, form.methodName, descFilter.trim() || undefined);
      const outcome = await arthasExec(connection.baseUrl, cmd, 15000);
      const groups = readLineLists(outcome.results);
      const check = lineListOk(outcome);
      if (!check.ok) {
        setListGroups([]);
        setListError(check.message ?? '列出可插桩行号失败');
      } else if (groups.length === 0) {
        setListGroups([]);
        setListError(check.message ?? '未返回可插桩行号（该版本可能不支持 line 或方法/描述不匹配）。');
      } else {
        setListGroups(groups);
        setListMsg('已发现 ' + groups.length + ' 个方法签名、' + groups.reduce((s, g) => s + g.lines.length, 0) + ' 个可插桩行（等效命令：' + cmd + '）。若只需其中部分行，请取消勾选其他行；不选则默认注入全部可插桩行。');
      }
    } catch (err) {
      setListGroups([]);
      setListError(errorMessage(err));
    } finally {
      setListing(false);
    }
  };

  const start = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!form.className.trim() || !form.methodName.trim()) { setFormError('请填写类名与方法名。'); return; }
    if (form.lines.length === 0) { setFormError('请至少勾选一个可插桩行号（先点击“列出可插桩行”）。'); return; }
    if (!form.classLoader.trim() && form.methodDesc) {
      // fine; methodDesc is optional disambiguator
    }
    if (!connected) { setFormError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    const commandToRun = buildLineCommand({
      ...form,
      ...(form.classLoader.trim() ? {} : {})
    });
    // If classLoader empty, still include --class/--method/--line; line uses --method name + --desc when provided.
    const id = startTask({
      kind: 'line',
      title: 'line ' + form.className.trim() + '.' + form.methodName.trim() + ':' + form.lines.join(','),
      command: commandToRun,
      page: 'line',
      ttlSeconds: form.limit.trim() ? null : 300
    });
    setTaskId(id);
    setSelectedHit(null);
  };

  const stop = () => { if (task) void stopTask(task.id); };
  const clearView = () => {
    if (task) clearTask(task.id);
    setTaskId(null);
    setSelectedHit(null);
    setListGroups([]);
    setListMsg(null);
    setListError(null);
  };

  return (
    <div className="page line-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">LINE PROBE · 源码行探针（独立 Arthas 会话）</div>
          <h1>源码行探针 <span className="h1-sub">line · list-lines / probe</span></h1>
          <p className="page-lead">发现可插桩源码行，选择行号并配置观察表达式；命中时展示线程、从方法入口到当前行的耗时以及参数与局部变量。</p>
        </div>
      </div>

      <div className="obs-layout">
        <form className="card obs-form" onSubmit={start}>
          <div className="obs-form-head">
            <h2><ScanLine size={15} /> Line 构建器</h2>
            <span className="obs-form-phase">line</span>
          </div>

          <div className="obs-field-grid">
            <label className="obs-field"><span>类名 <i>className</i></span><input type="text" className="obs-input mono" value={form.className} onChange={(e) => setForm({ ...form, className: e.target.value, lines: [], methodDesc: '' })} placeholder="com.example.Service" spellCheck={false} /></label>
            <label className="obs-field"><span>方法名 <i>methodName</i></span><input type="text" className="obs-input mono" value={form.methodName} onChange={(e) => setForm({ ...form, methodName: e.target.value, lines: [], methodDesc: '' })} placeholder="method" spellCheck={false} /></label>
          </div>

          <div className="line-step-head"><span>1</span> 方法描��筛选（可选）</div>
          <div className="line-discover-row">
            <input type="text" className="obs-input mono" value={descFilter} onChange={(e) => setDescFilter(e.target.value)} placeholder="方法描述子串，如 (Lcom/acme/demo/CreateOrderCmd;)" aria-label="方法描述筛选" />
            <button type="button" className="btn btn-sm" disabled={listing || !connected} onClick={() => void discoverLines()}>
              {listing ? <RefreshCw size={12} className="spin" /> : <Search size={12} />}
              列出可插桩行
            </button>
          </div>
          {listError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {listError}</div> : null}
          {listMsg ? <div className="obs-note">{listMsg}</div> : null}

          {listGroups.length > 0 ? (
            <>
              <div className="line-step-head"><span>2</span> 选择方法签名</div>
              <div className="line-group-list">
                {listGroups.map((g) => (
                  <button type="button" key={g.methodDesc} className={'line-group' + (selectedGroup?.methodDesc === g.methodDesc ? ' is-active' : '')} onClick={() => chooseGroup(g)}>
                    <span className="line-group-sig mono">{g.sourceFile || 'Unknown'}:{g.methodName}{shortDesc(g.methodDesc)}</span>
                    <span className="line-group-count mono">{g.lines.length} 行</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {selectedGroup ? (
            <>
              <div className="line-step-head"><span>3</span> 选择行号 <i>精确行号，不支持区间</i></div>
              <div className="line-pick-head">
                <span className="mono">{selectedGroup.className}.{selectedGroup.methodName}{shortDesc(selectedGroup.methodDesc)}</span>
                <span className="mono">{form.lines.length} / {selectedGroup.lines.length} 已选</span>
              </div>
              <div className="line-chips">
                {selectedGroup.lines.map((ln) => (
                  <button type="button" key={ln} className={'line-chip mono' + (form.lines.includes(ln) ? ' is-on' : '')} onClick={() => toggleLine(ln)} aria-pressed={form.lines.includes(ln)}>{ln}</button>
                ))}
              </div>
              <div className="line-chip-actions">
                <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, lines: [...selectedGroup.lines].sort((a, b) => a - b) }))}>全选</button>
                <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, lines: p.lines.slice(0, 1) }))} disabled={form.lines.length <= 1}>仅保留首行</button>
                <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, lines: [] }))} disabled={form.lines.length === 0}>清空选择</button>
              </div>
            </>
          ) : null}

          <div className="line-step-head"><span>4</span> 表达式与参数</div>
          <label className="obs-field"><span>观察表达式 <i>express</i></span><input type="text" className="obs-input mono" value={form.express} onChange={(e) => setForm({ ...form, express: e.target.value })} placeholder="{params, localVarMap}" spellCheck={false} /></label>
          <label className="obs-field"><span>条件表达式 <i>condition（可选）</i></span><input type="text" className="obs-input mono" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} placeholder="如 params[0].quantity > 1" spellCheck={false} /></label>
          <div className="obs-field-grid obs-grid-4">
            <label className="obs-field"><span>次数 -n</span><input type="text" className="obs-input mono" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} placeholder="10" /></label>
            <label className="obs-field"><span>展开层级 -x</span><select className="select obs-input" value={form.expand} onChange={(e) => setForm({ ...form, expand: Number(e.target.value) })}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option></select></label>
            <label className="obs-field"><span>ClassLoader -c</span><input type="text" className="obs-input mono" value={form.classLoader} onChange={(e) => setForm({ ...form, classLoader: e.target.value })} placeholder="可选" /></label>
            <label className="obs-field"><span>最大匹配 -m</span><input type="text" className="obs-input mono" value={form.maxMatch} onChange={(e) => setForm({ ...form, maxMatch: e.target.value })} placeholder="可选" /></label>
          </div>
          <div className="obs-check-row">
            <label className={'obs-toggle' + (form.stack ? ' is-on' : '')}><input type="checkbox" checked={form.stack} onChange={(e) => setForm({ ...form, stack: e.target.checked })} /><span>--stack 同时输出线程栈</span></label>
            {form.stack ? (
              <label className="obs-field inline-depth"><span>栈深度 --stack-depth</span><input type="text" className="obs-input mono" value={form.stackDepth} onChange={(e) => setForm({ ...form, stackDepth: e.target.value })} placeholder="10" /></label>
            ) : null}
          </div>
          {!form.limit.trim() ? <div className="obs-warn"><AlertTriangle size={13} /> 未填写 -n：无次数限制，将由桌面端 TTL（5 分钟）自动停止。</div> : null}
          <div className="obs-note">无 LocalVariableTable 时 <code>localVarMap</code> 可能为空；line 第一版只支持精确行号列表，不支持 51-57 区间。</div>
          {formError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {formError}</div> : null}

          <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{command}</code></div>

          <div className="obs-form-actions">
            <button type="submit" className="btn btn-primary" disabled={running || form.lines.length === 0}><Play size={14} />{running ? '探针运行中…' : '启动行探针'}</button>
            <button type="button" className="btn" disabled={running} onClick={() => { setForm({ ...defaultLineForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }); setListGroups([]); setListMsg(null); setListError(null); setFormError(null); }}>重置示例</button>
          </div>

          {lineTasks.length > 0 ? (
            <div className="obs-task-list">
              <span className="obs-task-list-label">本页任务</span>
              {lineTasks.map((t) => (
                <button type="button" key={t.id} className={'obs-task-item' + (t.id === taskId ? ' is-active' : '')} onClick={() => { setTaskId(t.id); setSelectedHit(null); }}>
                  <span className={'obs-task-dot is-' + t.status} />#{t.id} {t.command.slice(0, 46)}{t.command.length > 46 ? '…' : ''}
                </button>
              ))}
            </div>
          ) : null}
        </form>

        <div className="obs-results">
          <StreamToolbar
            task={task}
            label={task ? 'line · ' + task.title : '尚未启动 line 探针'}
            onStop={running ? stop : undefined}
            onClear={!running && task ? clearView : undefined}
            hint="命中事件为 line 事件：显示线程、行号与从方法入口到当前行的耗时；value 为 OGNL 文本（通常包含 params 与 localVarMap）。"
          />
          {task && task.status === 'error' && task.errorText ? <div className="obs-error large" role="alert"><AlertTriangle size={15} /> {task.errorText}</div> : null}
          {task && running && !task.stopping ? <div className="obs-warn"><AlertTriangle size={13} /> 行探针通过字节码增强实现，用完请点击“停止任务”或在任务中心停止；当前已接收 {hits.length} 次命中。</div> : null}

          {hits.length > 0 ? (
            <div className="obs-split">
              <section className="card obs-hit-list">
                <div className="obs-list-title">行命中 <span>{hits.length}</span></div>
                <div className="obs-hit-scroll">
                  {[...hits].reverse().map((hit) => (
                    <button type="button" key={hit.index} className={'obs-hit' + (hit.index === selectedHit ? ' is-active' : '')} onClick={() => setSelectedHit(hit.index)}>
                      <div className="obs-hit-top">
                        <span className="obs-hit-idx mono">#{hit.index}</span>
                        <span className="obs-ap">L{hit.lineNumber ?? '—'}</span>
                        <span className="obs-hit-cost mono">{hit.cost != null ? formatMsNumber(hit.cost) : '—'}</span>
                      </div>
                      <div className="obs-hit-ts mono">{hit.threadName} · {hit.timestamp || '—'}</div>
                      <div className="obs-hit-snippet mono">{hit.value.replace(/\s+/g, ' ').slice(0, 110)}{hit.value.length > 110 ? '…' : ''}</div>
                    </button>
                  ))}
                </div>
              </section>
              <section className="card obs-detail">
                {selectedHitObj ? (
                  <>
                    <div className="obs-detail-head">
                      <div>
                        <div className="obs-detail-title"><span className="obs-hit-idx mono">#{selectedHitObj.index}</span> <span className="obs-ap">line {selectedHitObj.lineNumber ?? '—'}</span> <code>{selectedHitObj.methodName}</code></div>
                        <div className="obs-detail-meta mono">线程 {selectedHitObj.threadName} · {selectedHitObj.timestamp || '—'} · {selectedHitObj.cost != null ? formatMsNumber(selectedHitObj.cost) : '—'}</div>
                      </div>
                    </div>
                    <div className="obs-detail-section">
                      <div className="obs-detail-label">对象树 <span>params / localVarMap</span></div>
                      <div className="obs-tree-scroll"><ObjectTreeViewer node={parseOgnlValue(selectedHitObj.value)} defaultDepth={2} /></div>
                    </div>
                    <details className="obs-raw"><summary>原始 value 文本</summary><pre>{selectedHitObj.value}</pre></details>
                  </>
                ) : <div className="muted small">在左侧选择一次行命中查看对象树。</div>}
              </section>
            </div>
          ) : (
            <div className="card obs-empty">
              <div className="obs-empty-icon"><ScanLine size={22} /></div>
              <h3>{running ? '正在等待源码行命中…' : '先发现可插桩行，再启动行探针'}</h3>
              <p>填写类与方法 → 点击“列出可插桩行” → 勾选行号 → 配置表达式 → 启动；默认示例 com.acme.demo.OrderService.createOrder 来自 P0 演示应用。</p>
            </div>
          )}

          {task ? (
            <details className="obs-raw obs-events-raw">
              <summary>原始事件（{task.events.length} 个事件 · {task.rawCount} 次拉取）</summary>
              <pre>{JSON.stringify(task.events.slice(-30), null, 2)}</pre>
            </details>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function shortDesc(desc: string): string {
  if (!desc) return '';
  return desc.length > 48 ? desc.slice(0, 46) + '…' : desc;
}
