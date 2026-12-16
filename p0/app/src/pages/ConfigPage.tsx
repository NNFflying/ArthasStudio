import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Eye, EyeOff, Gauge, Play, RefreshCw, ScrollText, Settings2, SlidersHorizontal, Tag } from 'lucide-react';
import { arthasExec, errorMessage } from '../lib/arthas';
import {
  LOGGER_LEVELS, buildLoggerCommand, buildMBeanCommand, buildOptionCommand, buildSyspropCommand,
  execErrorMessage, isHighRiskOption, isSensitiveKey, perfcounterHint, readLoggers, readMBeans, readOptionChange, readOptions, readPerfCounters, readProps,
  type GlobalOption, type LoggerInfo, type MBeanEntry, type OptionChange, type PerfCounter, type PropEntry
} from '../lib/p6';
import { useConnection } from '../state/ConnectionContext';

type ConfigTab = 'sysprop' | 'sysenv' | 'logger' | 'options' | 'mbean' | 'perfcounter';

const TABS: { id: ConfigTab; label: string; icon: typeof Settings2 }[] = [
  { id: 'sysprop', label: '系统属性', icon: Tag },
  { id: 'sysenv', label: '环境变量', icon: ScrollText },
  { id: 'logger', label: '日志级别', icon: SlidersHorizontal },
  { id: 'options', label: '全局开关', icon: Settings2 },
  { id: 'mbean', label: 'MBean', icon: Gauge },
  { id: 'perfcounter', label: 'PerfCounter', icon: Gauge }
];

export default function ConfigPage() {
  const { connection } = useConnection();
  const connected = connection.status === 'connected';
  const [tab, setTab] = useState<ConfigTab>('sysprop');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [props, setProps] = useState<PropEntry[]>([]);
  const [propFilter, setPropFilter] = useState('');
  const [showSecrets, setShowSecrets] = useState(false);
  const [loggers, setLoggers] = useState<LoggerInfo[]>([]);
  const [loggerFilter, setLoggerFilter] = useState('');
  const [loggerEdit, setLoggerEdit] = useState<{ name: string; current: string; next: string } | null>(null);
  const [options, setOptions] = useState<GlobalOption[]>([]);
  const [optionEdit, setOptionEdit] = useState<{ name: string; current: string; next: string; risky: boolean } | null>(null);
  const [optionChange, setOptionChange] = useState<OptionChange | null>(null);
  const [mbeans, setMbeans] = useState<MBeanEntry[]>([]);
  const [mbeanPattern, setMbeanPattern] = useState('com.acme:type=OrderStats');
  const [perfCounters, setPerfCounters] = useState<PerfCounter[]>([]);
  const [perfDetail, setPerfDetail] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);

  const filteredProps = useMemo(() => {
    const kw = propFilter.trim().toLowerCase();
    if (!kw) return props;
    return props.filter((p) => p.key.toLowerCase().includes(kw) || p.value.toLowerCase().includes(kw));
  }, [props, propFilter]);
  const filteredLoggers = useMemo(() => {
    const kw = loggerFilter.trim().toLowerCase();
    if (!kw) return loggers;
    return loggers.filter((l) => l.name.toLowerCase().includes(kw) || l.level.toLowerCase().includes(kw));
  }, [loggers, loggerFilter]);

  const run = async (label: string, command: string, onOk: (outcome: Awaited<ReturnType<typeof arthasExec>>) => void) => {
    setError(null);
    setMessage(null);
    if (!connected) { setError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setBusy(label);
    try {
      const outcome = await arthasExec(connection.baseUrl, command, 20000);
      const failure = execErrorMessage(outcome.results);
      if (failure) { setError(failure); return; }
      onOk(outcome);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const loadSysprop = () => run('sysprop', buildSyspropCommand(), (o) => {
    const list = readProps(o.results);
    setProps(list);
    setMessage('共 ' + list.length + ' 个系统属性（等效命令：sysprop）。敏感键默认遮蔽，可点击“显示敏感值”。');
  });

  const loadSysenv = () => run('sysenv', 'sysenv', (o) => {
    const list = readProps(o.results);
    setProps(list);
    setMessage('共 ' + list.length + ' 个环境变量（等效命令：sysenv）。只读视图，疑似密钥默认遮蔽。');
  });

  const loadLoggers = () => run('logger', 'logger', (o) => {
    const list = readLoggers(o.results);
    setLoggers(list);
    setMessage('共 ' + list.length + ' 个 logger（等效命令：logger）。级别修改通过 logger --name <n> --level <L> 执行。');
  });

  const applyLoggerLevel = () => {
    if (!loggerEdit) return;
    if (!loggerEdit.next) { setError('请选择目标级别。'); return; }
    run('logger-set', buildLoggerCommand(loggerEdit.name, loggerEdit.next), () => {
      setMessage('已执行 logger --name ' + loggerEdit.name + ' --level ' + loggerEdit.next + '；正在刷新列表。');
      setLoggerEdit(null);
      loadLoggers();
    });
  };

  const loadOptions = () => run('options', 'options', (o) => {
    const list = readOptions(o.results);
    setOptions(list);
    setMessage('共 ' + list.length + ' 个全局开关（等效命令：options）。unsafe 为高危项，需单独确认。');
  });

  const applyOption = () => {
    if (!optionEdit) return;
    run('options-set', buildOptionCommand(optionEdit.name, optionEdit.next), (o) => {
      const change = readOptionChange(o.results);
      setOptionChange(change);
      setMessage('已执行 options ' + optionEdit.name + ' ' + optionEdit.next + (change ? '（' + change.beforeValue + ' → ' + change.afterValue + '）' : '') + '。');
      setOptionEdit(null);
      loadOptions();
    });
  };

  const loadMBeans = () => run('mbean', buildMBeanCommand(mbeanPattern), (o) => {
    const list = readMBeans(o.results);
    setMbeans(list);
    setMessage(list.length > 0 ? '返回 ' + list.length + ' 个 MBean（等效命令：' + buildMBeanCommand(mbeanPattern) + '）。' : '未匹配到 MBean；可尝试通配名，例如 java.lang:type=*');
  });

  const loadPerfCounters = () => run('perfcounter', perfDetail ? 'perfcounter -d' : 'perfcounter', (o) => {
    const list = readPerfCounters(o.results);
    setPerfCounters(list);
    setMessage(list.length > 0 ? '返回 ' + list.length + ' 个计数器。' : 'Arthas 未返回计数器数据（当前平台/参数可能不支持）。');
  });

  const copy = (text: string, key: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(key);
        window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
      }).catch(() => undefined);
    }
  };

  const maskValue = (key: string, value: string) => (isSensitiveKey(key) && !showSecrets ? '••••••••' : value);

  const activeTab = TABS.find((t) => t.id === tab);

  return (
    <div className="page config-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">RUNTIME CONFIG · 系统属性 / 日志 / 开关 / MBean</div>
          <h1> <span className="h1-sub">sysprop · sysenv · logger · options · mbean · perfcounter</span></h1>
          <p className="page-lead">查看与修改 JVM ：系统属性、环境变量、日志级别、Arthas 全局开关、MBean 属性与 perf 计数器；所有修改前展示旧值与新值。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="obs-seg config-tabs" role="tablist" aria-label="配置视图">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => { setTab(t.id); setError(null); setMessage(null); }}>
              <Icon size={13} /> {t.label}
            </button>
          );
        })}
      </div>

      {error ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {error}</div> : null}
      {message ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{message}</span></div> : null}

      {tab === 'sysprop' || tab === 'sysenv' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">{tab === 'sysprop' ? '系统属性' : '环境变量'}</label>
              <input className="obs-input mono p3-search" value={propFilter} onChange={(e) => setPropFilter(e.target.value)} placeholder="按 key / value 筛选" aria-label="筛选属性" />
              <label className={'obs-toggle' + (showSecrets ? ' is-on' : '')}><input type="checkbox" checked={showSecrets} onChange={(e) => setShowSecrets(e.target.checked)} /><span>{showSecrets ? <Eye size={11} /> : <EyeOff size={11} />} 显示敏感值</span></label>
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={() => (tab === 'sysprop' ? loadSysprop() : loadSysenv())}>
                {busy ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {busy ? '读取中…' : '读取'}
              </button>
              <span className="obs-note mono">等效命令：{tab === 'sysprop' ? 'sysprop' : 'sysenv'}</span>
            </div>
          </div>
          <div className="card classes-table-wrap config-table">
            <table className="classes-table">
              <thead><tr><th>KEY</th><th>VALUE</th><th className="config-copy-col" /></tr></thead>
              <tbody>
                {filteredProps.map((p) => (
                  <tr key={p.key}>
                    <td className="mono config-key">{p.key}</td>
                    <td className="mono classes-break">{maskValue(p.key, p.value)}</td>
                    <td className="config-copy-col"><button type="button" className="icon-btn" onClick={() => copy(p.value, p.key)} title="复制值" aria-label="复制值">{copied === p.key ? <CheckCircle2 size={13} /> : <Copy size={13} />}</button></td>
                  </tr>
                ))}
                {filteredProps.length === 0 ? <tr><td colSpan={3} className="obs-note">{busy ? '读取中…' : '暂无数据，点击“读取”执行 ' + (tab === 'sysprop' ? 'sysprop' : 'sysenv') + '。'}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {tab === 'logger' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">Logger</label>
              <input className="obs-input mono p3-search" value={loggerFilter} onChange={(e) => setLoggerFilter(e.target.value)} placeholder="按名称/级别筛选" aria-label="筛选 logger" />
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={loadLoggers}>{busy === 'logger' ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {busy === 'logger' ? '读取中…' : '读取 logger'}</button>
              <span className="obs-note mono">等效命令：logger</span>
            </div>
          </div>
          {loggerEdit ? (
            <section className="card obs-confirm config-confirm" role="dialog" aria-label="确认修改日志级别">
              <h3><AlertTriangle size={16} /> 修改日志级别 {loggerEdit.name}</h3>
              <p>当前级别：<code className="mono">{loggerEdit.current || '—'}</code> → 目标级别：<code className="mono">{loggerEdit.next || '未选择'}</code>。等效命令：<code>{buildLoggerCommand(loggerEdit.name, loggerEdit.next || '<level>')}</code></p>
              <div className="config-level-row">
                {LOGGER_LEVELS.map((lv) => (
                  <button key={lv} type="button" className={'line-chip' + (loggerEdit.next === lv ? ' is-on' : '')} onClick={() => setLoggerEdit({ ...loggerEdit, next: lv })}>{lv}</button>
                ))}
              </div>
              <div className="obs-confirm-actions">
                <button type="button" className="btn btn-sm" onClick={() => setLoggerEdit(null)}>取消</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={busy != null || !loggerEdit.next} onClick={applyLoggerLevel}>{busy === 'logger-set' ? '应用中…' : '确认修改'}</button>
              </div>
            </section>
          ) : null}
          <div className="card classes-table-wrap config-table">
            <table className="classes-table">
              <thead><tr><th>Logger</th><th>Level</th><th>Effective</th><th>Appenders</th><th>ClassLoader</th><th>操作</th></tr></thead>
              <tbody>
                {filteredLoggers.map((l) => (
                  <tr key={l.name}>
                    <td className="mono config-key">{l.name}</td>
                    <td><span className="obs-ap">{l.level || '—'}</span></td>
                    <td className="mono">{l.effectiveLevel || '—'}</td>
                    <td className="mono classes-break">{l.appenders.map((a) => a.name).join(', ') || '—'}</td>
                    <td className="mono muted">{l.classLoaderHash || '—'}</td>
                    <td><button type="button" className="btn btn-sm" onClick={() => setLoggerEdit({ name: l.name, current: l.level, next: '' })}>改级别</button></td>
                  </tr>
                ))}
                {filteredLoggers.length === 0 ? <tr><td colSpan={6} className="obs-note">{busy === 'logger' ? '读取中…' : '暂无数据，点击“读取 logger”执行 logger。'}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {tab === 'options' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">全局开关</label>
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={loadOptions}>{busy === 'options' ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {busy === 'options' ? '读取中…' : '读取 options'}</button>
              <span className="obs-note mono">等效命令：options</span>
            </div>
          </div>
          {optionChange ? <div className="obs-note">最近一次变更：<code className="mono">{optionChange.name}</code> {optionChange.beforeValue} → {optionChange.afterValue}</div> : null}
          {optionEdit ? (
            <section className="card obs-confirm config-confirm" role="dialog" aria-label="确认修改全局开关">
              <h3><AlertTriangle size={16} /> 确认修改 {optionEdit.name}{optionEdit.risky ? '（高危）' : ''}</h3>
              <p>旧值：<code className="mono">{optionEdit.current}</code> → 新值：<code className="mono">{optionEdit.next || '（空）'}</code>。等效命令：<code>{buildOptionCommand(optionEdit.name, optionEdit.next || '<value>')}</code></p>
              {optionEdit.risky ? <div className="obs-warn"><AlertTriangle size={13} /> <code>unsafe</code> 允许增强 java.* 等系统类，可能导致 JVM 崩溃；仅在明确需要时开启，并尽快关闭。</div> : null}
              <div className="runtime-option-edit-row">
                <input className="obs-input mono" value={optionEdit.next} onChange={(e) => setOptionEdit({ ...optionEdit, next: e.target.value })} placeholder="新值（boolean 为 true/false）" aria-label="新值" />
                <button type="button" className="btn btn-sm" onClick={() => setOptionEdit(null)}>取消</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={busy != null || !optionEdit.next.trim()} onClick={applyOption}>{busy === 'options-set' ? '应用中…' : '确认修改'}</button>
              </div>
            </section>
          ) : null}
          <div className="card classes-table-wrap config-table">
            <table className="classes-table">
              <thead><tr><th>名称</th><th>值</th><th>类型</th><th>级别</th><th>说明</th><th>操作</th></tr></thead>
              <tbody>
                {options.map((o) => (
                  <tr key={o.name}>
                    <td className="mono config-key">{o.name}{isHighRiskOption(o.name) ? <span className="config-risky">高风险</span> : null}</td>
                    <td className="mono">{o.value}</td>
                    <td className="mono muted">{o.type}</td>
                    <td className="mono muted">{o.level}</td>
                    <td className="muted config-desc" title={o.description}>{o.summary || o.description}</td>
                    <td><button type="button" className="btn btn-sm" onClick={() => setOptionEdit({ name: o.name, current: o.value, next: o.value === 'true' ? 'false' : o.value === 'false' ? 'true' : o.value, risky: isHighRiskOption(o.name) })}>修改</button></td>
                  </tr>
                ))}
                {options.length === 0 ? <tr><td colSpan={6} className="obs-note">{busy === 'options' ? '读取中…' : '暂无数据，点击“读取 options”。'}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {tab === 'mbean' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">ObjectName</label>
              <input className="obs-input mono classes-pattern" value={mbeanPattern} onChange={(e) => setMbeanPattern(e.target.value)} placeholder="如 com.acme:type=OrderStats 或 java.lang:type=*" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') loadMBeans(); }} />
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={loadMBeans}>{busy === 'mbean' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {busy === 'mbean' ? '查询中…' : '查询 MBean'}</button>
              <span className="obs-note mono">等效命令：{buildMBeanCommand(mbeanPattern)}</span>
            </div>
          </div>
          <div className="config-mbean-grid">
            {mbeans.map((m) => (
              <section className="card obs-card" key={m.objectName}>
                <div className="obs-card-head"><h3 className="mono config-mbean-name">{m.objectName}</h3><span className="mono">{m.attributes.length} 属性</span></div>
                {m.attributes.length === 0 ? <div className="obs-note">未返回属性（可尝试 mbean -m 查看元数据，或使用 attribute-pattern）。</div> : (
                  <div className="classes-table-wrap">
                    <table className="classes-table">
                      <thead><tr><th>属性</th><th>值</th><th /></tr></thead>
                      <tbody>
                        {m.attributes.map((a) => (
                          <tr key={a.name}><td className="mono config-key">{a.name}</td><td className="mono classes-break">{a.value}</td><td className="config-copy-col"><button type="button" className="icon-btn" onClick={() => copy(a.value, m.objectName + ':' + a.name)} title="复制值" aria-label="复制值">{copied === m.objectName + ':' + a.name ? <CheckCircle2 size={13} /> : <Copy size={13} />}</button></td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}
            {mbeans.length === 0 ? <div className="card obs-empty"><div className="obs-empty-icon"><Gauge size={22} /></div><h3>{busy === 'mbean' ? '查询中…' : '查询 MBean 属性'}</h3><p>输入 ObjectName 或通配名后点击“查询 MBean”；演示应用提供 com.acme:type=OrderStats。</p></div> : null}
          </div>
        </>
      ) : null}

      {tab === 'perfcounter' ? (
        <>
          <div className="card p3-toolbar">
            <div className="p3-toolbar-row">
              <label className="p3-filter-label">PerfCounter</label>
              <label className={'obs-toggle' + (perfDetail ? ' is-on' : '')}><input type="checkbox" checked={perfDetail} onChange={(e) => setPerfDetail(e.target.checked)} /><span>-d 显示详情</span></label>
              <button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={loadPerfCounters}>{busy === 'perfcounter' ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} {busy === 'perfcounter' ? '读取中…' : '读取计数器'}</button>
              <span className="obs-note mono">等效命令：{perfDetail ? 'perfcounter -d' : 'perfcounter'}</span>
            </div>
          </div>
          <div className="obs-note">{perfcounterHint()}</div>
          <div className="card classes-table-wrap config-table">
            <table className="classes-table">
              <thead><tr><th>Name</th><th>Value</th><th>Unit</th><th>Variability</th></tr></thead>
              <tbody>
                {perfCounters.map((c) => (
                  <tr key={c.name}><td className="mono config-key">{c.name}</td><td className="mono">{c.value}</td><td className="mono muted">{c.unit || '—'}</td><td className="mono muted">{c.variability || '—'}</td></tr>
                ))}
                {perfCounters.length === 0 ? <tr><td colSpan={4} className="obs-note">{busy === 'perfcounter' ? '读取中…' : '暂无计数器数据（当前 JDK/平台可能需要额外 JVM 参数）。'}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <span className="hidden-tick" aria-hidden="true">{activeTab?.label}</span>
    </div>
  );
}
