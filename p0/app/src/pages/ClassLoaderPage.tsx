import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitBranch, Layers, Link2, Play, RefreshCw, Variable } from 'lucide-react';
import ObjectTreeViewer from '../components/ObjectTreeViewer';
import { arthasExec, errorMessage } from '../lib/arthas';
import { parseOgnlValue } from '../lib/observation';
import {
  VMTOOL_DANGEROUS, VMTOOL_HEAVY, buildClassLoaderCommand, buildGetstaticCommand, buildOgnlCommand, buildVmtoolCommand, defaultVmtoolForm, execErrorMessage,
  readClassLoaders, readGetstatic, readOgnlValue, readVmtoolValue, type ClassLoaderInfo, type ClassLoaderResult, type VmtoolAction, type VmtoolForm
} from '../lib/p6';
import { useConnection } from '../state/ConnectionContext';

type LoaderTab = 'classloader' | 'vmtool' | 'ognl' | 'getstatic';
const VMTOOL_ACTIONS: VmtoolAction[] = ['getInstances', 'heapAnalyze', 'referenceAnalyze', 'interruptThread', 'forceGc', 'mallocStats', 'mallocTrim'];

function ClassLoaderTree({ node, depth }: { node: ClassLoaderInfo; depth: number }) {
  return (
    <div>
      <div className="cl-row" style={{ paddingLeft: 6 + depth * 16 }}>
        <span className="cl-hash mono">{node.hash || 'null'}</span>
        <span className="cl-name mono" title={node.name}>{node.name || '(unnamed)'}</span>
        <span className="cl-count mono">{node.loadedCount} 类</span>
      </div>
      {node.children.map((child, i) => <ClassLoaderTree key={(child.hash || 'x') + ':' + i} node={child} depth={depth + 1} />)}
    </div>
  );
}

export default function ClassLoaderPage() {
  const { connection } = useConnection();
  const connected = connection.status === 'connected';
  const [tab, setTab] = useState<LoaderTab>('classloader');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [loaderResult, setLoaderResult] = useState<ClassLoaderResult | null>(null);
  const [loaderMode, setLoaderMode] = useState<'list' | 'tree' | 'urls' | 'stats'>('list');
  const [loaderHash, setLoaderHash] = useState('');

  const [vmtoolForm, setVmtoolForm] = useState<VmtoolForm>(() => ({ ...defaultVmtoolForm(), className: 'com.acme.demo.OrderService', limit: '3' }));
  const [vmtoolValue, setVmtoolValue] = useState<string | null>(null);
  const [dangerConfirm, setDangerConfirm] = useState<VmtoolAction | null>(null);

  const [ognlExpress, setOgnlExpress] = useState('@java.lang.System@getProperty("java.version")');
  const [ognlExpand, setOgnlExpand] = useState('2');
  const [ognlValue, setOgnlValue] = useState<string | null>(null);

  const [gsClass, setGsClass] = useState('com.acme.demo.OrderService');
  const [gsField, setGsField] = useState('SERVICE_VERSION');
  const [gsExpress, setGsExpress] = useState('');
  const [gsValue, setGsValue] = useState<{ fieldName: string; field: string } | null>(null);

  const loaderCmd = useMemo(() => buildClassLoaderCommand(loaderMode, { classLoader: loaderHash }), [loaderMode, loaderHash]);
  const vmtoolCmd = useMemo(() => buildVmtoolCommand(vmtoolForm), [vmtoolForm]);
  const ognlCmd = useMemo(() => buildOgnlCommand(ognlExpress, '', ognlExpand), [ognlExpress, ognlExpand]);
  const gsCmd = useMemo(() => buildGetstaticCommand(gsClass, gsField, gsExpress), [gsClass, gsField, gsExpress]);

  const run = async (label: string, command: string, onOk: (o: Awaited<ReturnType<typeof arthasExec>>) => void) => {
    setError(null);
    setMessage(null);
    if (!connected) { setError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setBusy(label);
    try {
      const outcome = await arthasExec(connection.baseUrl, command, 25000);
      const failure = execErrorMessage(outcome.results);
      if (failure) { setError(failure); return; }
      onOk(outcome);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const loadClassLoaders = () => run('classloader', loaderCmd, (o) => {
    const result = readClassLoaders(o.results);
    setLoaderResult(result);
    const total = countLoaders(result.classLoaders);
    setMessage('等效命令 ' + loaderCmd + ' · 返回 ' + total + ' 个 ClassLoader' + (result.urls.length > 0 ? ' · ' + result.urls.length + ' 个 URL' : '') + '。');
  });

  const runVmtool = (action?: VmtoolAction) => {
    const form = action ? { ...vmtoolForm, action } : vmtoolForm;
    if (action) setVmtoolForm(form);
    const command = buildVmtoolCommand(form);
    if (VMTOOL_DANGEROUS.includes(form.action)) {
      setDangerConfirm(form.action);
      return;
    }
    run('vmtool', command, (o) => {
      const value = readVmtoolValue(o.results);
      setVmtoolValue(value);
      setMessage(value ? '已执行 ' + command + '。' : '命令完成但未返回 value 文本；可查看错误或改用命令台。');
    });
  };

  const confirmDanger = () => {
    const action = dangerConfirm;
    if (!action) return;
    setDangerConfirm(null);
    const form = { ...vmtoolForm, action };
    run('vmtool', buildVmtoolCommand(form), (o) => {
      const value = readVmtoolValue(o.results);
      setVmtoolValue(value);
      setMessage('已执行 vmtool --action ' + action + (value ? '' : '（无 value 返回）') + '。');
    });
  };

  const runOgnl = () => run('ognl', ognlCmd, (o) => {
    const value = readOgnlValue(o.results);
    setOgnlValue(value);
    setMessage(value ? '已执行 ' + ognlCmd + '。' : '命令完成但未返回 value；请检查表达式或查看错误。');
  });

  const runGetstatic = () => run('getstatic', gsCmd, (o) => {
    const value = readGetstatic(o.results);
    setGsValue(value);
    setMessage(value ? '已读取静态字段 ' + value.fieldName + '。' : '命令完成但未返回 field 事件；请检查类名/字段名/ClassLoader。');
  });

  const activeVmtoolDesc = VMTOOL_DANGEROUS.includes(vmtoolForm.action)
    ? '高危操作：会强制 GC 或中断线程，可能影响业务；提交前会二次确认。'
    : VMTOOL_HEAVY.includes(vmtoolForm.action)
      ? '会遍历堆对象，可能造成较长停顿与高 CPU；建议在低峰期使用并设置合理 limit。'
      : '通过 vmtool 查询对象实例或执行对象操作。';

  const ognlTree = useMemo(() => (ognlValue ? parseOgnlValue(ognlValue) : null), [ognlValue]);
  const vmtoolTree = useMemo(() => (vmtoolValue ? parseOgnlValue(vmtoolValue) : null), [vmtoolValue]);
  const gsTree = useMemo(() => (gsValue ? parseOgnlValue(gsValue.field) : null), [gsValue]);

  return (
    <div className="page loader-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">CLASSLOADER & EXPRESSIONS · 类加载器、vmtool 与 OGNL</div>
          <h1>类加载器与表达式 <span className="h1-sub">classloader · vmtool · ognl · getstatic</span></h1>
          <p className="page-lead">查看 ClassLoader 层级与 URL、按类获取实例、执行 OGNL 表达式与读取静态字段；vmtool 的危险动作会二次确认。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="obs-seg config-tabs" role="tablist" aria-label="类加载器视图">
        <button type="button" role="tab" aria-selected={tab === 'classloader'} className={tab === 'classloader' ? 'is-active' : ''} onClick={() => { setTab('classloader'); setError(null); }}><Layers size={13} /> ClassLoader</button>
        <button type="button" role="tab" aria-selected={tab === 'vmtool'} className={tab === 'vmtool' ? 'is-active' : ''} onClick={() => { setTab('vmtool'); setError(null); }}><Variable size={13} /> vmtool</button>
        <button type="button" role="tab" aria-selected={tab === 'ognl'} className={tab === 'ognl' ? 'is-active' : ''} onClick={() => { setTab('ognl'); setError(null); }}><GitBranch size={13} /> OGNL</button>
        <button type="button" role="tab" aria-selected={tab === 'getstatic'} className={tab === 'getstatic' ? 'is-active' : ''} onClick={() => { setTab('getstatic'); setError(null); }}><Link2 size={13} /> getstatic</button>
      </div>

      {error ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {error}</div> : null}
      {message ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{message}</span></div> : null}

      {tab === 'classloader' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">模式</label>
              <div className="obs-seg">
                {(['list', 'tree', 'urls', 'stats'] as const).map((m) => (
                  <button key={m} type="button" className={loaderMode === m ? 'is-active' : ''} onClick={() => setLoaderMode(m)}>{m === 'list' ? '-l 列表' : m === 'tree' ? '-t 继承树' : m === 'urls' ? '-c URLs' : '-a 实例统计'}</button>
                ))}
              </div>
              <input className="obs-input mono p3-small-input" value={loaderHash} onChange={(e) => setLoaderHash(e.target.value)} placeholder="ClassLoader hash（-c，可选）" aria-label="ClassLoader hash" />
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={loadClassLoaders}>{busy === 'classloader' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {busy === 'classloader' ? '查询中…' : '查询 ClassLoader'}</button>
              <span className="obs-note mono">等效命令：{loaderCmd}</span>
            </div>
          </div>
          {loaderResult && loaderResult.urls.length > 0 ? (
            <section className="card obs-card">
              <div className="obs-card-head"><h3><Link2 size={15} /> URLs</h3><span className="mono">{loaderResult.urls.length} 项</span></div>
              <div className="cl-urls">
                {loaderResult.urls.map((u, i) => <code className="cl-url mono" key={i} title={u}>{u}</code>)}
              </div>
            </section>
          ) : null}
          {loaderResult && loaderResult.classLoaders.length > 0 ? (
            <section className="card obs-card">
              <div className="obs-card-head"><h3><Layers size={15} /> ClassLoader {loaderMode === 'tree' ? '继承树' : '列表'}</h3><span className="mono">{countLoaders(loaderResult.classLoaders)} 个</span></div>
              <div className="cl-tree classes-table-wrap">
                {loaderResult.classLoaders.map((n, i) => <ClassLoaderTree key={(n.hash || 'x') + ':' + i} node={n} depth={0} />)}
              </div>
            </section>
          ) : null}
          {!loaderResult ? <div className="card obs-empty"><div className="obs-empty-icon"><Layers size={22} /></div><h3>{busy === 'classloader' ? '查询中…' : '查询 ClassLoader'}</h3><p>选择模式后点击“查询 ClassLoader”；-c 可填入 hash 查看特定 ClassLoader 的 URLs。</p></div> : null}
        </>
      ) : null}

      {tab === 'vmtool' ? (
        <div className="p4-layout">
          <section className="card obs-form p4-form">
            <div className="obs-form-head"><h2><Variable size={15} /> vmtool</h2><span className="obs-form-phase">action</span></div>
            <label className="obs-field"><span>动作 <i>--action</i></span><select className="select obs-input" value={vmtoolForm.action} onChange={(e) => setVmtoolForm({ ...vmtoolForm, action: e.target.value as VmtoolAction })}>{VMTOOL_ACTIONS.map((a) => <option key={a} value={a}>{a}{VMTOOL_DANGEROUS.includes(a) ? '（高危）' : VMTOOL_HEAVY.includes(a) ? '（重型）' : ''}</option>)}</select></label>
            <div className="obs-note">{activeVmtoolDesc}</div>
            {vmtoolForm.action === 'getInstances' || vmtoolForm.action === 'referenceAnalyze' || vmtoolForm.action === 'heapAnalyze' ? (
              <label className="obs-field"><span>类名 <i>--className</i></span><input className="obs-input mono" value={vmtoolForm.className} onChange={(e) => setVmtoolForm({ ...vmtoolForm, className: e.target.value })} placeholder="com.example.Service" spellCheck={false} /></label>
            ) : null}
            {vmtoolForm.action === 'interruptThread' ? (
              <label className="obs-field"><span>线程 id <i>-t</i></span><input className="obs-input mono" value={vmtoolForm.threadId} onChange={(e) => setVmtoolForm({ ...vmtoolForm, threadId: e.target.value })} placeholder="从 thread 命令获取" /></label>
            ) : null}
            <div className="obs-field-grid obs-grid-4">
              <label className="obs-field"><span>limit <i>-l</i></span><input className="obs-input mono" value={vmtoolForm.limit} onChange={(e) => setVmtoolForm({ ...vmtoolForm, limit: e.target.value })} /></label>
              <label className="obs-field"><span>展开 -x</span><input className="obs-input mono" value={vmtoolForm.expand} onChange={(e) => setVmtoolForm({ ...vmtoolForm, expand: e.target.value })} /></label>
              <label className="obs-field"><span>classNum</span><input className="obs-input mono" value={vmtoolForm.classNum} onChange={(e) => setVmtoolForm({ ...vmtoolForm, classNum: e.target.value })} placeholder="heapAnalyze" /></label>
              <label className="obs-field"><span>objectNum</span><input className="obs-input mono" value={vmtoolForm.objectNum} onChange={(e) => setVmtoolForm({ ...vmtoolForm, objectNum: e.target.value })} placeholder="referenceAnalyze" /></label>
            </div>
            <label className="obs-field"><span>表达式 <i>--express（可选）</i></span><input className="obs-input mono" value={vmtoolForm.express} onChange={(e) => setVmtoolForm({ ...vmtoolForm, express: e.target.value })} placeholder="如 @java.lang.System@out" spellCheck={false} /></label>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{vmtoolCmd}</code></div>
            <div className="obs-form-actions"><button type="button" className={'btn ' + (VMTOOL_DANGEROUS.includes(vmtoolForm.action) ? 'btn-danger' : 'btn-primary')} disabled={busy != null || !connected} onClick={() => runVmtool()}>{busy === 'vmtool' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {busy === 'vmtool' ? '执行中…' : '执行 vmtool'}</button></div>
          </section>
          <div className="p4-results">
            <section className="card p4-card">
              <div className="obs-card-head"><h3><Variable size={15} /> 结果</h3></div>
              {vmtoolTree ? <div className="obs-tree-scroll"><ObjectTreeViewer node={vmtoolTree} defaultDepth={2} /></div> : <div className="obs-note">执行 vmtool 后在此展示返回的对象树（value 为 OGNL 文本）。</div>}
              {vmtoolValue ? <details className="obs-raw"><summary>原始 value</summary><pre>{vmtoolValue}</pre></details> : null}
            </section>
          </div>
        </div>
      ) : null}

      {tab === 'ognl' ? (
        <div className="p4-layout">
          <section className="card obs-form p4-form">
            <div className="obs-form-head"><h2><GitBranch size={15} /> OGNL 表达式</h2><span className="obs-form-phase">ognl</span></div>
            <div className="obs-warn"><AlertTriangle size={13} /> OGNL 可以调用方法并修改状态；请确认表达式安全后再执行。</div>
            <label className="obs-field"><span>表达式 <i>express</i></span><textarea className="obs-input mono hot-textarea" rows={3} value={ognlExpress} onChange={(e) => setOgnlExpress(e.target.value)} spellCheck={false} /></label>
            <div className="obs-field-grid">
              <label className="obs-field"><span>展开层级 -x</span><input className="obs-input mono" value={ognlExpand} onChange={(e) => setOgnlExpand(e.target.value)} /></label>
              <label className="obs-field"><span>示例</span><select className="select obs-input" value="" onChange={(e) => { if (e.target.value) setOgnlExpress(e.target.value); }}><option value="">选择示例…</option><option value={'@java.lang.System@getProperty("java.version")'}>读取系统属性</option><option value={'@java.lang.Runtime@getRuntime().availableProcessors()'}>CPU 核数</option><option value={'@java.lang.System@getenv()'}>全部环境变量</option><option value={'new java.util.Date()'}>当前时间</option></select></label>
            </div>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{ognlCmd}</code></div>
            <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runOgnl}>{busy === 'ognl' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 执行表达式</button></div>
          </section>
          <div className="p4-results">
            <section className="card p4-card">
              <div className="obs-card-head"><h3><GitBranch size={15} /> 结果</h3></div>
              {ognlTree ? <div className="obs-tree-scroll"><ObjectTreeViewer node={ognlTree} defaultDepth={2} /></div> : <div className="obs-note">执行后展示 OGNL 返回的对象树与原始文本。</div>}
              {ognlValue ? <details className="obs-raw"><summary>原始 value</summary><pre>{ognlValue}</pre></details> : null}
            </section>
          </div>
        </div>
      ) : null}

      {tab === 'getstatic' ? (
        <div className="p4-layout">
          <section className="card obs-form p4-form">
            <div className="obs-form-head"><h2><Link2 size={15} /> getstatic</h2><span className="obs-form-phase">static field</span></div>
            <label className="obs-field"><span>类名</span><input className="obs-input mono" value={gsClass} onChange={(e) => setGsClass(e.target.value)} placeholder="com.example.Service" spellCheck={false} /></label>
            <label className="obs-field"><span>字段名</span><input className="obs-input mono" value={gsField} onChange={(e) => setGsField(e.target.value)} placeholder="SERVICE_VERSION" spellCheck={false} /></label>
            <label className="obs-field"><span>遍历表达式 <i>可选</i></span><input className="obs-input mono" value={gsExpress} onChange={(e) => setGsExpress(e.target.value)} placeholder="如 null 或 @java.lang.System@out" spellCheck={false} /></label>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{gsCmd}</code></div>
            <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runGetstatic}>{busy === 'getstatic' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 读取静态字段</button></div>
          </section>
          <div className="p4-results">
            <section className="card p4-card">
              <div className="obs-card-head"><h3><Link2 size={15} /> 结果{gsValue ? ' · ' + gsValue.fieldName : ''}</h3></div>
              {gsTree ? <div className="obs-tree-scroll"><ObjectTreeViewer node={gsTree} defaultDepth={2} /></div> : <div className="obs-note">读取后展示字段值对象树。</div>}
              {gsValue ? <details className="obs-raw"><summary>原始 field</summary><pre>{gsValue.field}</pre></details> : null}
            </section>
          </div>
        </div>
      ) : null}

      {dangerConfirm ? (
        <div className="overlay obs-confirm-overlay" role="presentation" onMouseDown={() => setDangerConfirm(null)}>
          <div className="card obs-confirm" role="dialog" aria-modal="true" aria-label="确认高危 vmtool 动作" onMouseDown={(e) => e.stopPropagation()}>
            <h3><AlertTriangle size={16} /> 确认执行 vmtool {dangerConfirm}？</h3>
            <p>{dangerConfirm === 'forceGc' ? '将触发一次 Full GC，可能造成明显停顿并影响业务响应。' : '将中断目标线程（interruptThread），可能让正在执行的业务逻辑提前退出。'} 等效命令：<code>{buildVmtoolCommand({ ...vmtoolForm, action: dangerConfirm })}</code></p>
            <div className="obs-confirm-actions">
              <button type="button" className="btn btn-sm" onClick={() => setDangerConfirm(null)}>取消</button>
              <button type="button" className="btn btn-sm btn-danger" disabled={busy != null} onClick={confirmDanger}>{busy === 'vmtool' ? '执行中…' : '确认执行'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function countLoaders(list: ClassLoaderInfo[]): number {
  let total = 0;
  const walk = (nodes: ClassLoaderInfo[]) => { for (const n of nodes) { total += 1; walk(n.children); } };
  walk(list);
  return total;
}
