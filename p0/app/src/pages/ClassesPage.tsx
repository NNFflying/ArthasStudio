import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Code2, Copy, ListTree, Play, RefreshCw, Search } from 'lucide-react';
import { arthasExec, errorMessage } from '../lib/arthas';
import type { ArthasEvent } from '../lib/arthas';
import { execStatusError, buildJadCommand, buildScCommand, buildSmCommand, defaultScForm, readJad, readScClasses, readSmMethods, type JadResult, type ScClass, type SmMethod } from '../lib/p3';
import { useConnection } from '../state/ConnectionContext';

const EXAMPLE_CLASS = 'com.acme.demo.OrderService';
const EXAMPLE_PATTERN = 'com.acme.demo.*';

type ClassTab = 'overview' | 'methods' | 'source';

export default function ClassesPage() {
  const { connection } = useConnection();
  const [pattern, setPattern] = useState(EXAMPLE_PATTERN);
  const [details, setDetails] = useState(true);
  const [fields, setFields] = useState(true);
  const [regex, setRegex] = useState(false);
  const [classLoader, setClassLoader] = useState('');
  const [limit, setLimit] = useState('');
  const [scClasses, setScClasses] = useState<ScClass[]>([]);
  const [scMsg, setScMsg] = useState<string | null>(null);
  const [scError, setScError] = useState<string | null>(null);
  const [scLoading, setScLoading] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [tab, setTab] = useState<ClassTab>('overview');
  const [smMethods, setSmMethods] = useState<SmMethod[]>([]);
  const [smError, setSmError] = useState<string | null>(null);
  const [smLoading, setSmLoading] = useState(false);
  const [smMethodPattern, setSmMethodPattern] = useState('');
  const [jad, setJad] = useState<JadResult | null>(null);
  const [jadError, setJadError] = useState<string | null>(null);
  const [jadLoading, setJadLoading] = useState(false);
  const [jadMethod, setJadMethod] = useState('');
  const [jadSourceOnly, setJadSourceOnly] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);

  const connected = connection.status === 'connected';
  const selected = useMemo(() => scClasses.find((c) => c.name === selectedName) ?? null, [scClasses, selectedName]);
  const scCommand = useMemo(() => buildScCommand({ pattern, details, fields, regex, classLoader, limit }), [pattern, details, fields, regex, classLoader, limit]);

  const copyText = (text: string, key: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(key);
        window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
      }).catch(() => undefined);
    }
  };

  const runSc = async () => {
    setScError(null);
    setScMsg(null);
    if (!pattern.trim()) { setScError('请填写类名模式，例如 com.acme.demo.*'); return; }
    if (!connected) { setScError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setScLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, scCommand, 15000);
      const statusError = execStatusError(outcome.results);
      const found = readScClasses(outcome.results);
      if (statusError) {
        setScClasses([]);
        setScError(statusError);
      } else {
        setScClasses(found);
        setScMsg(found.length > 0 ? '匹配 ' + found.length + ' 个类（等效命令：' + scCommand + '）' : '没有匹配的类；可尝试通配模式或修改筛选条件。');
        if (found.length > 0 && !found.some((c) => c.name === selectedName)) setSelectedName(found[0].name);
      }
      setSmMethods([]);
      setJad(null);
    } catch (err) {
      setScClasses([]);
      setScError(errorMessage(err));
    } finally {
      setScLoading(false);
    }
  };

  const runSm = async (target: ScClass) => {
    setSmError(null);
    if (!connected) { setSmError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setSmLoading(true);
    try {
      const cmd = buildSmCommand({ className: target.name, methodPattern: smMethodPattern, details: true, regex: false, classLoader: target.classLoaderHash || classLoader, limit: '' });
      const outcome = await arthasExec(connection.baseUrl, cmd, 12000);
      const statusError = execStatusError(outcome.results);
      if (statusError) { setSmMethods([]); setSmError(statusError); }
      else setSmMethods(readSmMethods(outcome.results));
    } catch (err) {
      setSmMethods([]);
      setSmError(errorMessage(err));
    } finally {
      setSmLoading(false);
    }
  };

  const runJad = async (target: ScClass) => {
    setJadError(null);
    if (!connected) { setJadError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setJadLoading(true);
    try {
      const cmd = buildJadCommand(target.name, jadMethod, target.classLoaderHash || classLoader, jadSourceOnly);
      const outcome = await arthasExec(connection.baseUrl, cmd, 30000);
      const statusError = execStatusError(outcome.results);
      if (statusError) { setJad(null); setJadError(statusError); }
      else {
        const result = readJad(outcome.results);
        if (result && result.source) setJad(result);
        else { setJad(null); setJadError('jad 未返回 source 事件。'); }
      }
    } catch (err) {
      setJad(null);
      setJadError(errorMessage(err));
    } finally {
      setJadLoading(false);
    }
  };

  const selectClass = (cls: ScClass) => {
    setSelectedName(cls.name);
    setSmMethods([]);
    setSmError(null);
    setJad(null);
    setJadError(null);
    setSmMethodPattern('');
  };

  useEffect(() => {
    if (tab === 'methods' && selected && smMethods.length === 0 && !smLoading && !smError) void runSm(selected);
    if (tab === 'source' && selected && !jad && !jadLoading && !jadError) void runJad(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedName]);

  const sourceLines = useMemo(() => (jad ? jad.source.split('\n') : []), [jad]);
  const jadLineMap = useMemo(() => {
    if (!jad) return new Set<number>();
    const set = new Set<number>();
    for (const value of Object.values(jad.mappings)) set.add(value);
    return set;
  }, [jad]);

  return (
    <div className="page classes-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">CLASS BROWSER · sc / sm / jad（同步 exec）</div>
          <h1>类浏览器 <span className="h1-sub">sc · sm · jad</span></h1>
          <p className="page-lead">搜索已加载类，查看类元数据与字段、方法签名列表，并反编译阅读源码；反编译结果仅供参考，编译以 mc 结果为准。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="card p3-toolbar">
        <div className="p3-toolbar-row">
          <label className="p3-filter-label">类名模式</label>
          <input className="obs-input mono classes-pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="com.example.* 或完整类名" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') void runSc(); }} />
          <label className={'obs-toggle' + (details ? ' is-on' : '')}><input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /><span>-d 元数据</span></label>
          <label className={'obs-toggle' + (fields ? ' is-on' : '')}><input type="checkbox" checked={fields} onChange={(e) => setFields(e.target.checked)} /><span>-f 字段</span></label>
          <label className={'obs-toggle' + (regex ? ' is-on' : '')}><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /><span>-E 正则</span></label>
          <input className="obs-input mono p3-small-input" value={classLoader} onChange={(e) => setClassLoader(e.target.value)} placeholder="ClassLoader -c（可选）" aria-label="ClassLoader" />
          <input className="obs-input mono p3-small-input" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="-n 限制（可选）" aria-label="结果限制" />
          <button type="button" className="btn btn-primary" disabled={scLoading || !connected} onClick={() => void runSc()}>
            {scLoading ? <RefreshCw size={14} className="spin" /> : <Search size={14} />}
            {scLoading ? '搜索中…' : '搜索已加载类'}
          </button>
        </div>
        <div className="p3-cmd-line"><span>等效命令</span><code className="mono">{scCommand}</code></div>
      </div>

      {scError ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {scError}</div> : null}
      {scMsg ? <div className="obs-note">{scMsg}</div> : null}

      <div className="classes-layout">
        <section className="card classes-list-card">
          <div className="classes-list-head"><h3><ListTree size={15} /> 匹配的类</h3><span className="mono">{scClasses.length} 个</span></div>
          {scClasses.length === 0 ? (
            <div className="classes-empty">
              <div className="jvm-empty-icon"><BookOpen size={20} /></div>
              <h3>{scLoading ? '正在搜索…' : '还没有类结果'}</h3>
              <p>默认模式 <code>com.acme.demo.*</code> 可匹配 P0 演示应用中的 OrderService、HotfixTarget 等类；也可输入完整类名后回车。</p>
            </div>
          ) : (
            <div className="classes-list">
              {scClasses.map((cls) => (
                <button type="button" key={cls.name + ':' + cls.classLoaderHash} className={'classes-item' + (cls.name === selectedName ? ' is-active' : '')} onClick={() => selectClass(cls)} title={cls.name}>
                  <span className="classes-item-name mono">{cls.name}</span>
                  <span className="classes-item-meta">
                    {cls.classLoaderHash ? <span className="classes-cl mono">CL {cls.classLoaderHash}</span> : null}
                    {cls.fields.length > 0 ? <span className="classes-cl mono">{cls.fields.length} 字段</span> : null}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="card classes-detail-card">
          {!selected ? (
            <div className="classes-empty">
              <div className="jvm-empty-icon"><BookOpen size={20} /></div>
              <h3>选择一个类查看详情</h3>
              <p>左侧选择搜索结果后，这里会显示概览、方法列表与反编译源码。</p>
            </div>
          ) : (
            <>
              <div className="classes-detail-head">
                <div>
                  <div className="classes-detail-title mono">{selected.name}</div>
                  <div className="classes-detail-meta mono">ClassLoader {selected.classLoaderHash || '—'}{selected.codeSource ? ' · ' + selected.codeSource : ''}</div>
                </div>
                <div className="obs-seg" role="tablist" aria-label="类视图">
                  <button type="button" role="tab" aria-selected={tab === 'overview'} className={tab === 'overview' ? 'is-active' : ''} onClick={() => setTab('overview')}>概览</button>
                  <button type="button" role="tab" aria-selected={tab === 'methods'} className={tab === 'methods' ? 'is-active' : ''} onClick={() => setTab('methods')}>方法</button>
                  <button type="button" role="tab" aria-selected={tab === 'source'} className={tab === 'source' ? 'is-active' : ''} onClick={() => setTab('source')}>反编译</button>
                </div>
              </div>

              {tab === 'overview' ? (
                <div className="classes-overview">
                  <dl className="classes-kv">
                    <div><dt>类名</dt><dd className="mono">{selected.name}</dd></div>
                    <div><dt>修饰符</dt><dd className="mono">{selected.modifiers || '—'}</dd></div>
                    <div><dt>ClassLoader</dt><dd className="mono">{selected.classLoaderHash || '—'}</dd></div>
                    <div><dt>父类</dt><dd className="mono">{selected.superClass.length > 0 ? selected.superClass.join(', ') : '—'}</dd></div>
                    <div><dt>接口</dt><dd className="mono">{selected.interfaces.length > 0 ? selected.interfaces.join(', ') : '—'}</dd></div>
                    <div><dt>CodeSource</dt><dd className="mono classes-break">{selected.codeSource || '—'}</dd></div>
                    <div><dt>ClassLoader 链</dt><dd className="mono classes-break">{selected.classLoader.length > 0 ? selected.classLoader.join(' → ') : '—'}</dd></div>
                    <div><dt>注解</dt><dd className="mono">{selected.annotations.length > 0 ? selected.annotations.join(', ') : '—'}</dd></div>
                  </dl>
                  <div className="classes-fields-head">
                    <h4>字段 <span className="mono">{selected.fields.length}</span></h4>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('methods')}><ListTree size={12} /> 查看方法</button>
                  </div>
                  {selected.fields.length === 0 ? (
                    <div className="obs-note">没有返回字段（可能未开启 -f，或该类没有字段）。</div>
                  ) : (
                    <div className="classes-table-wrap">
                      <table className="classes-table">
                        <thead><tr><th>名称</th><th>类型</th><th>修饰符</th></tr></thead>
                        <tbody>
                          {selected.fields.map((f) => (
                            <tr key={f.name}><td className="mono classes-break">{f.name}</td><td className="mono classes-break">{f.type}</td><td className="mono">{f.modifier}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : null}

              {tab === 'methods' ? (
                <div className="classes-panel">
                  <div className="classes-panel-toolbar">
                    <input className="obs-input mono" value={smMethodPattern} onChange={(e) => setSmMethodPattern(e.target.value)} placeholder="方法名模式（可选）" aria-label="方法名模式" />
                    <button type="button" className="btn btn-sm" disabled={smLoading || !connected} onClick={() => void runSm(selected)}>{smLoading ? <RefreshCw size={12} className="spin" /> : <Play size={12} />} 重新查询方法</button>
                    <span className="obs-note mono">等效命令：{buildSmCommand({ className: selected.name, methodPattern: smMethodPattern, details: true, regex: false, classLoader: selected.classLoaderHash || classLoader, limit: '' })}</span>
                  </div>
                  {smError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {smError}</div> : null}
                  {smLoading && smMethods.length === 0 ? <div className="obs-note"><RefreshCw size={12} className="spin" /> 正在执行 sm -d …</div> : null}
                  {smMethods.length === 0 && !smLoading && !smError ? <div className="obs-note">暂无方法结果。</div> : null}
                  <div className="classes-method-list">
                    {smMethods.map((m, i) => (
                      <div className="classes-method" key={i}>
                        <div className="classes-method-head">
                          <code className="classes-method-sig">{m.modifier ? m.modifier + ' ' : ''}{m.constructor ? '\u003cinit\u003e' : m.methodName}({m.parameters.join(', ')}){m.returnType ? ' : ' + m.returnType : ''}</code>
                          <button type="button" className="btn btn-sm" onClick={() => { setJadMethod(m.constructor ? '' : m.methodName); setTab('source'); void runJad({ ...selected, name: selected.name }); }} title="跳到反编译并尝试按该方法过滤">反编译此方法</button>
                        </div>
                        <div className="classes-method-meta mono">descriptor: {m.descriptor || '—'}{m.exceptions.length > 0 ? ' · throws ' + m.exceptions.join(', ') : ''}</div>
                        {m.annotations.length > 0 ? <div className="classes-method-meta mono">annotations: {m.annotations.join(', ')}</div> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {tab === 'source' ? (
                <div className="classes-panel">
                  <div className="classes-panel-toolbar">
                    <input className="obs-input mono" value={jadMethod} onChange={(e) => setJadMethod(e.target.value)} placeholder="方法名过滤（可选）" aria-label="反编译方法名" />
                    <label className={'obs-toggle' + (jadSourceOnly ? ' is-on' : '')}><input type="checkbox" checked={jadSourceOnly} onChange={(e) => setJadSourceOnly(e.target.checked)} /><span>--source-only</span></label>
                    <button type="button" className="btn btn-sm" disabled={jadLoading || !connected} onClick={() => void runJad(selected)}>{jadLoading ? <RefreshCw size={12} className="spin" /> : <Code2 size={12} />} 重新反编译</button>
                    {jad ? <button type="button" className="btn btn-sm" onClick={() => copyText(jad.source, 'jad')}><Copy size={12} /> {copied === 'jad' ? '已复制' : '复制源码'}</button> : null}
                  </div>
                  <div className="obs-note mono">等效命令：{buildJadCommand(selected.name, jadMethod, selected.classLoaderHash || classLoader, jadSourceOnly)}</div>
                  {jadError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {jadError}</div> : null}
                  {jadLoading && !jad ? <div className="obs-note"><RefreshCw size={12} className="spin" /> 正在执行 jad --source-only …</div> : null}
                  {jad ? (
                    <>
                      <div className="jad-note"><AlertTriangle size={12} /> 反编译结果仅供参考（可能含 CFR 伪代码或语法问题），编译以 <code>mc</code> 结果为准；共 {sourceLines.length} 行。</div>
                      <div className="jad-code" role="region" aria-label="反编译源码">
                        {sourceLines.map((line, i) => (
                          <div className={'jad-line' + (jadLineMap.has(i + 1) ? ' is-mapped' : '')} key={i}>
                            <span className="jad-ln mono">{i + 1}</span>
                            <span className="jad-text mono">{line || ' '}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
