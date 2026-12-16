import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, History, Play, RefreshCw, Trash2, X } from 'lucide-react';
import ObjectTreeViewer from '../components/ObjectTreeViewer';
import StreamToolbar from '../components/StreamToolbar';
import { arthasExec, errorMessage } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';
import { useTasks, type ObsTask } from '../state/TaskContext';
import type { ArthasEvent } from '../lib/arthas';
import {
  buildTtRecordCommand,
  defaultTtRecordForm,
  numValue,
  parseOgnlValue,
  shortClass,
  strValue,
  type TtRecordForm
} from '../lib/observation';
import { formatDurationMs, formatMsNumber } from '../lib/format';

const EXAMPLE_CLASS = 'com.acme.demo.OrderService';
const EXAMPLE_METHOD = 'createOrder';

interface TtRecord {
  index: number | null;
  className: string;
  methodName: string;
  cost: number | null;
  timestamp: string;
  object: string;
  isReturn: boolean;
  isThrow: boolean;
  returnObj: string;
  throwExp: string;
  params: unknown;
  raw: Record<string, unknown>;
}

interface DetailState {
  record: TtRecord | null;
  loading: boolean;
  error: string | null;
  watchExpr: string;
  watchValue: string | null;
  watchError: string | null;
  watching: boolean;
  replayInfo: string | null;
  replayError: string | null;
  replaying: boolean;
}

function readTtRecords(events: ArthasEvent[]): TtRecord[] {
  const records: TtRecord[] = [];
  for (const event of events) {
    if (event.type !== 'tt') continue;
    const list = Array.isArray(event.timeFragmentList) ? (event.timeFragmentList as Record<string, unknown>[]) : [];
    const single = event.timeFragment && typeof event.timeFragment === 'object' ? [event.timeFragment as Record<string, unknown>] : [];
    for (const item of [...list, ...single]) {
      records.push({
        index: numValue(item.index),
        className: strValue(item.className) ?? '',
        methodName: strValue(item.methodName) ?? '',
        cost: numValue(item.cost),
        timestamp: strValue(item.timestamp) ?? '',
        object: strValue(item.object) ?? '',
        isReturn: item.return === true,
        isThrow: item.throw === true,
        returnObj: strValue(item.returnObj) ?? (item.returnObj != null && String(item.returnObj) !== 'null' ? JSON.stringify(item.returnObj) : ''),
        throwExp: strValue(item.throwExp) ?? (item.throwExp != null && String(item.throwExp) !== 'null' ? JSON.stringify(item.throwExp) : ''),
        params: item.params,
        raw: item
      });
    }
  }
  return records;
}

function parseDetailRecord(results: ArthasEvent[]): TtRecord | null {
  const event = results.find((r) => r.type === 'tt' && r.timeFragment);
  const found = readTtRecords(event ? [event] : []);
  return found[0] ?? null;
}

function isOk(outcome: { results: ArthasEvent[] }): { ok: boolean; message: string | null } {
  const status = outcome.results.find((r) => r.type === 'status');
  const code = status && typeof status.statusCode === 'number' ? status.statusCode : null;
  if (code != null && code !== 0) return { ok: false, message: (status && typeof status.message === 'string' && status.message) || '状态码 ' + code };
  const msg = outcome.results.find((r) => r.type === 'message' && typeof r.message === 'string' && !r.message.toLowerCase().startsWith('welcome'));
  return { ok: true, message: msg && typeof msg.message === 'string' ? msg.message : null };
}

export default function TtPage() {
  const { connection } = useConnection();
  const { tasks, startTask, stopTask, clearTask } = useTasks();
  const [form, setForm] = useState<TtRecordForm>(() => ({ ...defaultTtRecordForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }));
  const [taskId, setTaskId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState(false);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [confirmReplay, setConfirmReplay] = useState<TtRecord | null>(null);
  const [replayTimes, setReplayTimes] = useState('1');
  const [replayInterval, setReplayInterval] = useState('1000');
  const [selectedRecord, setSelectedRecord] = useState<TtRecord | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [detailExpr, setDetailExpr] = useState('{params, returnObj, throwExp}');

  const ttTasks = useMemo(() => tasks.filter((t) => t.kind === 'tt'), [tasks]);
  const task: ObsTask | null = taskId != null ? tasks.find((t) => t.id === taskId) ?? null : null;
  const connected = connection.status === 'connected';
  const running = Boolean(task && (task.status === 'starting' || task.status === 'running'));

  useEffect(() => {
    if (taskId != null && tasks.some((t) => t.id === taskId)) return;
    if (ttTasks.length > 0) setTaskId(ttTasks[ttTasks.length - 1].id);
    else if (taskId != null) setTaskId(null);
  }, [tasks, taskId, ttTasks]);

  const taskRecords = useMemo(() => (task ? readTtRecords(task.events) : []), [task]);
  const latestBatch = useMemo(() => { const ev = [...(task?.events ?? [])].reverse().find((e) => e.type === 'tt' && Array.isArray(e.timeFragmentList)); return ev ? readTtRecords([ev]) : []; }, [task]);

  const command = useMemo(() => buildTtRecordCommand(form), [form]);

  const flash = (text: string, isError = false) => {
    setBanner(text);
    setBannerError(isError);
    window.setTimeout(() => setBanner((current) => (current === text ? null : current)), 5000);
  };

  const runSimple = async (label: string, commandText: string, onDone: (outcome: { results: ArthasEvent[]; raw: Record<string, unknown> }) => void) => {
    if (!connected) { flash('尚未连接 Arthas。', true); return; }
    setBusyAction(label);
    try {
      const outcome = await arthasExec(connection.baseUrl, commandText, 15000);
      onDone({ results: outcome.results, raw: outcome.raw as Record<string, unknown> });
    } catch (err) {
      flash(errorMessage(err), true);
    } finally {
      setBusyAction(null);
    }
  };

  const start = (event: FormEvent) => {
    event.preventDefault();
    if (!form.className.trim() || !form.methodName.trim()) { setFormError('请填写类名与方法名。'); return; }
    if (!connected) { setFormError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    const id = startTask({
      kind: 'tt',
      title: 'tt -t ' + form.className.trim() + '.' + form.methodName.trim(),
      command,
      page: 'tt',
      ttlSeconds: form.limit.trim() ? null : 300
    });
    setTaskId(id);
    setFormError(null);
  };

  const stop = () => { if (task) void stopTask(task.id); };
  const clearView = () => { if (task) clearTask(task.id); setTaskId(null); setDetail(null); };

  const loadList = () => {
    void runSimple('list', 'tt -l', ({ results, raw }) => {
      const ev = results.find((r) => r.type === 'tt');
      const loaded = ev ? readTtRecords([ev]) : [];
      if (!task) {
        flash(loaded.length > 0 ? 'tt -l 返回 ' + loaded.length + ' 条记录（当前没有可关联的本页录制任务，仅显示提示）。' : 'tt -l 未返回记录。');
        return;
      }
      setDetail(null);
      flash('tt -l 已执行；tt -l 结果不会覆盖当前任务的实时录制流。如新开终端录制，请使用命令台 tt -l 查看。');
    });
  };

  const openDetail = (record: TtRecord) => {
    setSelectedRecord(record);
    setDetail({ record, loading: true, error: null, watchExpr: detailExpr, watchValue: null, watchError: null, watching: false, replayInfo: null, replayError: null, replaying: false });
    if (record.index == null) { setDetail((d) => (d ? { ...d, loading: false, error: '该记录缺少 index' } : d)); return; }
    void runSimple('detail', 'tt -i ' + record.index, ({ results }) => {
      const parsed = parseDetailRecord(results);
      setDetail((d) => (d ? { ...d, record: parsed ?? record, loading: false, error: parsed ? null : (results.find((r) => r.type === 'message')?.message as string) || null } : d));
    });
  };

  const applyWatch = () => {
    if (!detail?.record) return;
    const index = detail.record.index;
    if (index == null || !detailExpr.trim()) return;
    const expr = detailExpr.trim();
    setDetail((d) => (d ? { ...d, watching: true, watchError: null, watchValue: null, watchExpr: expr } : d));
    void runSimple('watch-expr', "tt -w '" + expr.replace(/'/g, "'\\''") + "' -x 2 -i " + index, ({ results }) => {
      const watchEvent = results.find((r) => r.type === 'tt' && typeof r.watchValue === 'string');
      setDetail((d) => {
        if (!d) return d;
        if (watchEvent) return { ...d, watching: false, watchValue: String(watchEvent.watchValue), watchError: null };
        const check = isOk({ results });
        return { ...d, watching: false, watchError: check.ok ? '未返回 watchValue 事件' : check.message ?? '执行失败' };
      });
    });
  };

  const doReplay = async () => {
    const record = confirmReplay;
    if (!record || record.index == null) return;
    setDetail((d) => (d ? { ...d, replaying: true, replayError: null, replayInfo: null } : d));
    const parts = ['tt', '-i', String(record.index), '-p'];
    const times = Number(replayTimes);
    if (Number.isFinite(times) && times > 1) parts.push('--replay-times', String(Math.floor(times)));
    if (replayInterval.trim()) parts.push('--replay-interval', replayInterval.trim());
    setBusyAction('replay');
    try {
      const outcome = await arthasExec(connection.baseUrl, parts.join(' '), 20000);
      const check = isOk(outcome);
      const msg = check.ok ? (check.message || '重放已完成') : (check.message || '重放失败');
      setDetail((d) => (d ? { ...d, replaying: false, replayInfo: check.ok ? msg + '（等效命令：' + parts.join(' ') + '）' : null, replayError: check.ok ? null : msg } : d));
      flash(check.ok ? '重放已完成' : '重放失败：' + msg, !check.ok);
    } catch (err) {
      const message = errorMessage(err);
      setDetail((d) => (d ? { ...d, replaying: false, replayError: message } : d));
      flash(message, true);
    } finally {
      setBusyAction(null);
      setConfirmReplay(null);
    }
  };

  const deleteRecord = (record: TtRecord) => {
    if (record.index == null) return;
    void runSimple('delete', 'tt -d -i ' + record.index, ({ results }) => {
      const check = isOk({ results });
      if (check.ok) {
        if (detail?.record?.index === record.index) setDetail(null);
        setSelectedRecord((s) => (s?.index === record.index ? null : s));
        flash('已删除记录 #' + record.index + '，后续 tt -l 将不再包含该记录。');
      } else {
        flash(check.message ?? '删除失败', true);
      }
    });
  };

  const deleteAll = () => {
    void runSimple('delete-all', 'tt --delete-all', ({ results }) => {
      const check = isOk({ results });
      setConfirmDeleteAll(false);
      if (check.ok) {
        setDetail(null);
        setSelectedRecord(null);
        flash('tt --delete-all 已执行，所有 TT 记录已清空。');
      } else {
        flash(check.message ?? '清空失败', true);
      }
    });
  };

  const recordCount = taskRecords.length;
  const totalNotice = 'TT 保留对象引用，默认最多 100 条，完成后请清理。';

  return (
    <div className="page tt-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">TIME TUNNEL · 调用现场录制与回放（独立 Arthas 会话）</div>
          <h1>时空隧道 <span className="h1-sub">tt · record / inspect / replay</span></h1>
          <p className="page-lead">录制方法调用现场，在列表中查看参数与返回值，应用观察表达式，按需重放调用（会真实执行一次），并清理记录释放内存。</p>
        </div>
        <div className="page-actions">
          <span className="tt-notice"><AlertTriangle size={13} /> {totalNotice}</span>
        </div>
      </div>

      {banner ? (
        <div className={'obs-banner' + (bannerError ? ' is-error' : '')} role={bannerError ? 'alert' : 'status'}>
          {bannerError ? <AlertTriangle size={14} /> : <History size={14} />}
          <span>{banner}</span>
          <button type="button" className="obs-banner-close" onClick={() => setBanner(null)} aria-label="关闭提示"><X size={13} /></button>
        </div>
      ) : null}

      <div className="obs-layout">
        <form className="card obs-form" onSubmit={start}>
          <div className="obs-form-head">
            <h2><History size={15} /> TT 录制</h2>
            <span className="obs-form-phase">tt -t</span>
          </div>

          <div className="obs-field-grid">
            <label className="obs-field"><span>类名 <i>className</i></span><input type="text" className="obs-input mono" value={form.className} onChange={(e) => setForm({ ...form, className: e.target.value })} placeholder="com.example.Service" spellCheck={false} /></label>
            <label className="obs-field"><span>方法名 <i>methodName</i></span><input type="text" className="obs-input mono" value={form.methodName} onChange={(e) => setForm({ ...form, methodName: e.target.value })} placeholder="method" spellCheck={false} /></label>
          </div>
          <label className="obs-field"><span>条件表达式 <i>condition（可选，OGNL）</i></span><input type="text" className="obs-input mono" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} placeholder="params[0].quantity > 1" spellCheck={false} /></label>
          <div className="obs-field-grid obs-grid-4">
            <label className="obs-field"><span>记录条数 -n</span><input type="text" className="obs-input mono" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} placeholder="10" /></label>
            <label className="obs-field"><span>周期 -c（可选）</span><input type="text" className="obs-input mono" value={form.cycles} onChange={(e) => setForm({ ...form, cycles: e.target.value })} placeholder="如 5" /></label>
            <label className="obs-field"><span>最大匹配 -m</span><input type="text" className="obs-input mono" value={form.maxMatch} onChange={(e) => setForm({ ...form, maxMatch: e.target.value })} placeholder="可选" /></label>
          </div>
          <div className="obs-check-row">
            <label className={'obs-toggle' + (form.regex ? ' is-on' : '')}><input type="checkbox" checked={form.regex} onChange={(e) => setForm({ ...form, regex: e.target.checked })} /><span>-E 正则匹配</span></label>
          </div>
          {!form.limit.trim() ? <div className="obs-warn"><AlertTriangle size={13} /> 未填写 -n：TT 记录会持续累积并占用目标 JVM 内存；桌面端将在 TTL 5 分钟后自动停止录制。</div> : null}
          {formError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {formError}</div> : null}

          <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{command}</code></div>

          <div className="obs-form-actions">
            <button type="submit" className="btn btn-primary" disabled={running}><Play size={14} />{running ? '录制中…' : '开始录制'}</button>
            <button type="button" className="btn" disabled={running} onClick={() => { setForm({ ...defaultTtRecordForm(), className: EXAMPLE_CLASS, methodName: EXAMPLE_METHOD }); setFormError(null); }}>重置示例</button>
          </div>

          <div className="tt-manage">
            <div className="tt-manage-title">记录管理（exec 同步命令）</div>
            <div className="tt-manage-actions">
              <button type="button" className="btn btn-sm" disabled={!connected || busyAction != null || running} onClick={loadList} title="执行 tt -l 查看已记录的调用列表"><RefreshCw size={12} className={busyAction === 'list' ? 'spin' : ''} /> 查看已录制列表（tt -l）</button>
              <button type="button" className="btn btn-sm btn-danger-soft" disabled={!connected || busyAction != null} onClick={() => setConfirmDeleteAll(true)} title="执行 tt --delete-all 清空全部 TT 记录"><Trash2 size={12} /> 清空全部记录</button>
            </div>
            <div className="obs-note">当前任务已接收到 {recordCount} 条记录。tt -l / tt -d / tt --delete-all 通过同步 exec 执行；先停止录制再清理，避免持续产生新记录。</div>
          </div>

          {ttTasks.length > 0 ? (
            <div className="obs-task-list">
              <span className="obs-task-list-label">本页任务</span>
              {ttTasks.map((t) => (
                <button type="button" key={t.id} className={'obs-task-item' + (t.id === taskId ? ' is-active' : '')} onClick={() => { setTaskId(t.id); setDetail(null); setSelectedRecord(null); }}>
                  <span className={'obs-task-dot is-' + t.status} />#{t.id} {t.command.slice(0, 46)}{t.command.length > 46 ? '…' : ''}
                </button>
              ))}
            </div>
          ) : null}
        </form>

        <div className="obs-results">
          <StreamToolbar
            task={task}
            label={task ? 'tt · ' + task.title : '尚未启动 TT 录制'}
            onStop={running ? stop : undefined}
            onClear={!running && task ? clearView : undefined}
            hint="录制事件 timeFragmentList 实时追加；点击“详情”执行 tt -i 查看记录，观察表达式执行 tt -w，重放执行 tt -i -p。"
          />
          {task && task.status === 'error' && task.errorText ? <div className="obs-error large" role="alert"><AlertTriangle size={15} /> {task.errorText}</div> : null}

          {latestBatch.length > 0 ? (
            <section className="card obs-card">
              <div className="obs-card-head"><h3>录制记录</h3><span className="mono">本次录制 {taskRecords.length} 条 · 最近批次 {latestBatch.length} 条</span></div>
              <div className="tt-table-wrap">
                <table className="tt-table">
                  <thead><tr><th>INDEX</th><th>时间</th><th>耗时</th><th>类型</th><th>OBJECT</th><th>方法</th><th>操作</th></tr></thead>
                  <tbody>
                    {[...latestBatch].reverse().map((record, i) => {
                      const active = selectedRecord?.index != null && selectedRecord.index === record.index;
                      return (
                        <tr key={(record.index ?? 'n') + ':' + i} className={active ? 'is-active' : ''}>
                          <td className="mono">{record.index ?? '—'}</td>
                          <td className="mono tt-ts">{record.timestamp || '—'}</td>
                          <td className="mono">{record.cost != null ? formatMsNumber(record.cost) : '—'}</td>
                          <td>{record.isThrow ? <span className="tt-flag is-throw">EXP</span> : record.isReturn ? <span className="tt-flag is-return">RET</span> : <span className="tt-flag">—</span>}</td>
                          <td className="mono">{record.object || '—'}</td>
                          <td><code>{shortClass(record.className)}.{record.methodName}</code></td>
                          <td>
                            <div className="tt-row-actions">
                              <button type="button" className="btn btn-sm" disabled={record.index == null || busyAction != null} onClick={() => openDetail(record)}>详情</button>
                              <button type="button" className="btn btn-sm btn-danger-soft" disabled={record.index == null || busyAction != null} onClick={() => { setSelectedRecord(record); setConfirmReplay(record); }} title="会真实执行一次方法调用">重放</button>
                              <button type="button" className="btn btn-sm" disabled={record.index == null || busyAction != null} onClick={() => deleteRecord(record)} title="tt -d -i <index>">删除</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {detail && selectedRecord ? (
            <section className="card obs-card tt-detail">
              <div className="obs-card-head">
                <h3>记录详情 <span className="mono">#{selectedRecord.index ?? '—'}</span></h3>
                <button type="button" className="btn btn-sm" onClick={() => setDetail(null)}><X size={12} /> 关闭详情</button>
              </div>
              {detail.loading ? <div className="obs-note"><RefreshCw size={12} className="spin" /> 正在执行 tt -i {selectedRecord.index}…</div> : null}
              {detail.error ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {detail.error}</div> : null}
              {detail.record ? (
                <>
                  <div className="tt-detail-meta mono">
                    <span>{shortClass(detail.record.className)}.{detail.record.methodName}</span>
                    <span>{detail.record.timestamp}</span>
                    <span>耗时 {detail.record.cost != null ? formatMsNumber(detail.record.cost) : '—'}</span>
                    <span>对象 {detail.record.object || '—'}</span>
                    {detail.record.isThrow ? <span className="tt-flag is-throw">异常</span> : null}
                  </div>
                  <div className="tt-detail-grid">
                    <div>
                      <div className="obs-detail-label">params <span>tt -i 返回</span></div>
                      <pre className="obs-pre">{JSON.stringify(detail.record.params ?? [], null, 2)}</pre>
                    </div>
                    <div>
                      <div className="obs-detail-label">returnObj</div>
                      <pre className="obs-pre">{detail.record.returnObj || '—'}</pre>
                    </div>
                    <div>
                      <div className="obs-detail-label">throwExp</div>
                      <pre className="obs-pre">{detail.record.throwExp || '—'}</pre>
                    </div>
                  </div>
                  <div className="tt-watch">
                    <div className="obs-detail-label">观察表达式 <span>tt -w &lt;express&gt; -x 2 -i {detail.record.index}</span></div>
                    <div className="tt-watch-row">
                      <input type="text" className="obs-input mono" value={detailExpr} onChange={(e) => setDetailExpr(e.target.value)} placeholder="{params, returnObj, throwExp}" spellCheck={false} />
                      <button type="button" className="btn btn-sm btn-primary" disabled={detail.watching || busyAction != null || !detailExpr.trim()} onClick={applyWatch}>{detail.watching ? <RefreshCw size={12} className="spin" /> : <Play size={12} />} 执行观察</button>
                    </div>
                    {detail.watchValue != null ? (
                      <div className="tt-watch-result">
                        <div className="obs-detail-label">观察结果</div>
                        <div className="obs-tree-scroll"><ObjectTreeViewer node={parseOgnlValue(detail.watchValue)} defaultDepth={2} /></div>
                        <details className="obs-raw"><summary>原始 watchValue</summary><pre>{detail.watchValue}</pre></details>
                      </div>
                    ) : null}
                    {detail.watchError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {detail.watchError}</div> : null}
                  </div>
                  {detail.replayInfo ? <div className="obs-note">{detail.replayInfo}</div> : null}
                  {detail.replayError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {detail.replayError}</div> : null}
                  <div className="tt-detail-actions">
                    <button type="button" className="btn btn-sm btn-danger-soft" disabled={busyAction != null} onClick={() => setConfirmReplay(detail.record)}><Play size={12} /> 重放此记录（tt -i {detail.record.index} -p）</button>
                    <button type="button" className="btn btn-sm" disabled={busyAction != null} onClick={() => detail.record && deleteRecord(detail.record)}><Trash2 size={12} /> 删除此记录</button>
                  </div>
                </>
              ) : null}
            </section>
          ) : null}

          {!task || (!running && taskRecords.length === 0 && !detail) ? (
            <div className="card obs-empty">
              <div className="obs-empty-icon"><History size={22} /></div>
              <h3>{running ? '正在录制方法调用…' : '配置录制后进入时空隧道'}</h3>
              <p>{totalNotice} 推荐从少量次数（-n）开始录制，查看完成后按需删除单条或清空全部记录。</p>
            </div>
          ) : null}

          {task ? (
            <details className="obs-raw obs-events-raw">
              <summary>原始事件（{task.events.length} 个事件 · {task.rawCount} 次拉取）</summary>
              <pre>{JSON.stringify(task.events.slice(-30), null, 2)}</pre>
            </details>
          ) : null}
        </div>
      </div>

      {confirmDeleteAll ? (
        <div className="overlay obs-confirm-overlay" role="presentation" onMouseDown={() => setConfirmDeleteAll(false)}>
          <div className="card obs-confirm" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <h3><AlertTriangle size={16} /> 清空全部 TT 记录？</h3>
            <p>将执行等效命令 <code>tt --delete-all</code>，删除目标 JVM 中全部 TT 记录并释放其保留的对象引用。此操作不可撤销。</p>
            <div className="obs-confirm-actions">
              <button type="button" className="btn btn-sm" onClick={() => setConfirmDeleteAll(false)}>取消</button>
              <button type="button" className="btn btn-sm btn-danger" disabled={busyAction != null} onClick={deleteAll}>{busyAction === 'delete-all' ? '执行中…' : '确认清空'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmReplay ? (
        <div className="overlay obs-confirm-overlay" role="presentation" onMouseDown={() => setConfirmReplay(null)}>
          <div className="card obs-confirm" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <h3><AlertTriangle size={16} /> 重放记录 #{confirmReplay.index}？</h3>
            <p>重放由 Arthas 内部线程发起，会丢失原线程的 ThreadLocal，并且会<strong>真实执行一次方法调用</strong>（可能修改业务状态或产生外部调用）。等效命令：<code>tt -i {confirmReplay.index} -p</code></p>
            <div className="obs-field-grid obs-grid-2">
              <label className="obs-field"><span>重放次数 --replay-times</span><input type="text" className="obs-input mono" value={replayTimes} onChange={(e) => setReplayTimes(e.target.value)} /></label>
              <label className="obs-field"><span>重放间隔 --replay-interval（ms）</span><input type="text" className="obs-input mono" value={replayInterval} onChange={(e) => setReplayInterval(e.target.value)} /></label>
            </div>
            <div className="obs-confirm-actions">
              <button type="button" className="btn btn-sm" onClick={() => setConfirmReplay(null)} disabled={busyAction != null}>取消</button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => void doReplay()} disabled={busyAction != null}>{busyAction === 'replay' ? '重放中…' : '确认重放'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
