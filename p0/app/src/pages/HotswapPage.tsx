import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Code2, FileCode2, History, ListTree, Play, RefreshCw, RotateCcw, ShieldAlert, Trash2, Upload, X } from 'lucide-react';
import { arthasExec, errorMessage } from '../lib/arthas';
import {
  buildDumpCommand, buildJadCommand, buildMcCommand, buildRedefineCommand, buildResetCommand,
  buildRetransformApplyCommand, buildRetransformDeleteAllCommand, buildRetransformDeleteCommand, buildRetransformListCommand, buildRetransformTriggerCommand,
  execStatusError, readDumpFiles, readJad, readMc, readRedefine, readReset, readRetransform, type DumpClassFile, type McResult, type RedefineResult, type ResetAffect, type RetransformResult
} from '../lib/p3';
import { useConnection } from '../state/ConnectionContext';

const DEMO_CLASS = 'com.acme.demo.HotfixTarget';
type ApplyMode = 'retransform' | 'redefine';
type HotswapStep = 1 | 2 | 3 | 4;

export default function HotswapPage() {
  const { connection } = useConnection();
  const connected = connection.status === 'connected';
  const [step, setStep] = useState<HotswapStep>(1);
  const [className, setClassName] = useState(DEMO_CLASS);
  const [classLoader, setClassLoader] = useState('');
  const [jad, setJad] = useState<string | null>(null);
  const [jadError, setJadError] = useState<string | null>(null);
  const [jadLoading, setJadLoading] = useState(false);
  const [dumpDir, setDumpDir] = useState('arthas-output/dump');
  const [dumped, setDumped] = useState<DumpClassFile[]>([]);
  const [dumpError, setDumpError] = useState<string | null>(null);
  const [dumpLoading, setDumpLoading] = useState(false);
  const [mcSource, setMcSource] = useState('');
  const [mcOutDir, setMcOutDir] = useState('arthas-output/mc');
  const [mcResult, setMcResult] = useState<McResult | null>(null);
  const [mcError, setMcError] = useState<string | null>(null);
  const [mcLoading, setMcLoading] = useState(false);
  const [applyMode, setApplyMode] = useState<ApplyMode>('retransform');
  const [applyPath, setApplyPath] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyMessage, setApplyMessage] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [lastApplyMode, setLastApplyMode] = useState<ApplyMode | null>(null);
  const [entries, setEntries] = useState<RetransformResult['entries']>([]);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [entryLoading, setEntryLoading] = useState(false);
  const [entryMessage, setEntryMessage] = useState<string | null>(null);
  const [redefineResult, setRedefineResult] = useState<RedefineResult | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resetResult, setResetResult] = useState<ResetAffect | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [redefineConfirmOpen, setRedefineConfirmOpen] = useState(false);

  const applyFirst = useMemo(() => {
    if (dumped.length > 0) return dumped[0].location;
    if (mcResult && mcResult.files.length > 0) return mcResult.files[0];
    return '';
  }, [dumped, mcResult]);

  useEffect(() => { if (applyFirst && !applyPath) setApplyPath(applyFirst); }, [applyFirst, applyPath]);

  // Auto-load: step 2 -> jad, step 4 -> retransform list
  useEffect(() => {
    if (!connected) return;
    if (step === 2 && className.trim() && !jad && !jadLoading && !jadError) void loadJad();
    if (step === 4 && entries.length === 0 && !entryLoading && !entryError) void loadEntries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, connected]);

  const ensureConnected = (): boolean => {
    if (!connected) { setJadError('尚未连接 Arthas，请先连接目标 JVM。'); return false; }
    return true;
  };

  const loadJad = async () => {
    setJadError(null);
    if (!className.trim()) { setJadError('请先填写目标类名。'); return; }
    if (!connected) { setJadError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setJadLoading(true);
    try {
      const command = buildJadCommand(className.trim(), '', classLoader.trim(), true);
      const outcome = await arthasExec(connection.baseUrl, command, 30000);
      const err = execStatusError(outcome.results);
      if (err) { setJad(null); setJadError(err); }
      else {
        const result = readJad(outcome.results);
        setJad(result ? result.source : null);
        if (!result || !result.source) setJadError('jad 未返回 source 事件。');
        if (result && result.source && !mcResult) setMcSource(result.source);
      }
    } catch (e) { setJad(null); setJadError(errorMessage(e)); }
    finally { setJadLoading(false); }
  };

  const runDump = async () => {
    setDumpError(null);
    if (!className.trim()) { setDumpError('请先填写目标类名。'); return; }
    if (!ensureConnected()) return;
    setDumpLoading(true);
    try {
      const command = buildDumpCommand(className.trim(), dumpDir.trim(), classLoader.trim());
      const outcome = await arthasExec(connection.baseUrl, command, 15000);
      const err = execStatusError(outcome.results);
      if (err) { setDumped([]); setDumpError(err); }
      else { const files = readDumpFiles(outcome.results); setDumped(files); if (files.length === 0) setDumpError('dump 未返回 dumpedClasses 事件。'); }
    } catch (e) { setDumpError(errorMessage(e)); }
    finally { setDumpLoading(false); }
  };

  const runMc = async () => {
    setMcError(null);
    setMcResult(null);
    if (!mcSource.trim()) { setMcError('请先填写或加载要编译的 Java 源码文件路径（目标 JVM 可访问的路径）。'); return; }
    if (!ensureConnected()) return;
    setMcLoading(true);
    try {
      const command = buildMcCommand({ sources: mcSource.trim(), outputDir: mcOutDir.trim(), classLoader: classLoader.trim() });
      const outcome = await arthasExec(connection.baseUrl, command, 30000);
      const err = execStatusError(outcome.results);
      if (err) setMcError(err);
      else {
        const result = readMc(outcome.results);
        setMcResult(result);
        if (result.files.length === 0 && !result.message) setMcError('mc 未返回 files 事件；编译可能失败，请查看终端输出。');
      }
    } catch (e) { setMcError(errorMessage(e)); }
    finally { setMcLoading(false); }
  };

  const doApply = async () => {
    if (!applyPath.trim()) { setApplyError('请填写 .class 文件路径（目标 JVM 可访问）。'); setConfirmOpen(false); return; }
    if (confirmName.trim() !== shortName(className)) { return; }
    if (!ensureConnected()) return;
    setApplyBusy(true);
    setApplyError(null);
    setApplyMessage(null);
    try {
      const command = applyMode === 'retransform' ? buildRetransformApplyCommand({ classLoader: classLoader.trim(), classPaths: normalizePath(applyPath) }) : buildRedefineCommand({ classLoader: classLoader.trim(), classPaths: normalizePath(applyPath) });
      const outcome = await arthasExec(connection.baseUrl, command, 30000);
      const err = execStatusError(outcome.results);
      if (err) { setApplyError(err); setConfirmOpen(false); return; }
      setConfirmOpen(false);
      setLastApplyMode(applyMode);
      if (applyMode === 'retransform') {
        const rt = readRetransform(outcome.results);
        const ids = rt.ids.length > 0 ? rt.ids.join(', ') : (rt.classes.length > 0 ? rt.classes.join(', ') : '—');
        setApplyMessage('retransform 已应用：classes=' + (rt.classes.join(', ') || className) + ' · ids=' + ids + ' · count=' + (rt.count ?? '—') + '。可在下方条目表查看/回滚。');
        setRedefineResult(null);
        await loadEntries();
      } else {
        const rd = readRedefine(outcome.results);
        setRedefineResult(rd);
        setApplyMessage('redefine 已应用：' + (rd.classes.join(', ') || className) + '（redefinitionCount=' + (rd.count ?? '—') + '）。注意：redefine 不能增删字段/方法，且原类不可恢复，reset 无效。');
      }
    } catch (e) { setApplyError(errorMessage(e)); setConfirmOpen(false); }
    finally { setApplyBusy(false); }
  };

  const loadEntries = async () => {
    setEntryError(null);
    if (!connected) { setEntryError('尚未连接 Arthas。'); return; }
    setEntryLoading(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildRetransformListCommand(), 15000);
      const err = execStatusError(outcome.results);
      if (err) { setEntryError(err); setEntries([]); }
      else { const rt = readRetransform(outcome.results); setEntries(rt.entries); }
    } catch (e) { setEntryError(errorMessage(e)); }
    finally { setEntryLoading(false); }
  };

  const deleteEntry = async (id: number | null) => {
    if (id == null) return;
    setEntryMessage(null);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildRetransformDeleteCommand(id), 15000);
      const err = execStatusError(outcome.results);
      if (err) setEntryError(err);
      else { setEntryMessage('已删除 retransform 条目 #' + id + '；需重新触发（--classPattern）才会对后续加载/匹配类生效。'); await loadEntries(); }
    } catch (e) { setEntryError(errorMessage(e)); }
  };

  const deleteAllEntries = async () => {
    setEntryMessage(null);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildRetransformDeleteAllCommand(), 15000);
      const err = execStatusError(outcome.results);
      if (err) setEntryError(err);
      else { setEntryMessage('已执行 retransform --deleteAll，清空全部条目。'); await loadEntries(); }
    } catch (e) { setEntryError(errorMessage(e)); }
  };

  const triggerAgain = async () => {
    setEntryMessage(null);
    if (!className.trim()) { setEntryError('请先填写目标类名。'); return; }
    try {
      const outcome = await arthasExec(connection.baseUrl, buildRetransformTriggerCommand(className.trim(), classLoader.trim()), 15000);
      const err = execStatusError(outcome.results);
      if (err) setEntryError(err);
      else { const rt = readRetransform(outcome.results); setEntryMessage('已按 --classPattern 重新触发：' + (rt.classes.join(', ') || className) + '（count=' + (rt.count ?? '—') + '）。'); await loadEntries(); }
    } catch (e) { setEntryError(errorMessage(e)); }
  };

  const doReset = async () => {
    setResetError(null);
    setResetResult(null);
    if (!connected) { setResetError('尚未连接 Arthas。'); setResetConfirmOpen(false); return; }
    setResetBusy(true);
    try {
      const outcome = await arthasExec(connection.baseUrl, buildResetCommand(), 15000);
      const err = execStatusError(outcome.results);
      if (err) setResetError(err); else { setResetResult(readReset(outcome.results)); setEntryMessage(null); await loadEntries(); }
      setResetConfirmOpen(false);
    } catch (e) { setResetError(errorMessage(e)); setResetConfirmOpen(false); }
    finally { setResetBusy(false); }
  };

  const submitConfirm = (event: FormEvent) => { event.preventDefault(); if (confirmName.trim() === shortName(className)) void doApply(); };
  const pickPath = (path: string) => setApplyPath(normalizePath(path));
  const stickApplyPath = () => { if (applyFirst) setApplyPath(applyFirst); };

  return (
    <div className="page hotswap-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">HOTSWAP · 发布向导与字节码增强条目管理</div>
          <h1>热更新工作台 <span className="h1-sub">jad · dump · mc · retransform · redefine · reset</span></h1>
          <p className="page-lead">用 4 步向导呈现热更新全过程：选目标与反编译 → 备份/编译 → 校验确认并应用 → 条目管理与回滚；默认推荐 retransform，redefine 仅作为高风险备选。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <ol className="hot-steps" aria-label="热更新步骤">
        {[{ n: 1, label: '选目标' }, { n: 2, label: '反编译与备份' }, { n: 3, label: '编译与路径' }, { n: 4, label: '校验、应用与回滚' }].map((s) => (
          <li key={s.n}><button type="button" className={'hot-step' + (step === s.n ? ' is-active' : step > s.n ? ' is-done' : '')} onClick={() => setStep(s.n as HotswapStep)}><span className="hot-step-n">{s.n}</span><span>{s.label}</span></button></li>
        ))}</ol>

      {step === 1 ? (
        <section className="card obs-form hot-card">
          <div className="obs-form-head"><h2><FileCode2 size={15} /> 第 1 步 · 选择目标类与 ClassLoader</h2><span className="obs-form-phase">target</span></div>
          <div className="obs-field-grid">
            <label className="obs-field"><span>目标类 <i>className</i></span><input className="obs-input mono" value={className} onChange={(e) => { setClassName(e.target.value); setJad(null); setJadError(null); setDumped([]); setMcResult(null); setApplyPath(''); setApplyMessage(null); setApplyError(null); setRedefineResult(null); }} placeholder="com.example.HotfixTarget" spellCheck={false} /></label>
            <label className="obs-field"><span>ClassLoader Hash <i>-c（可选）</i></span><input className="obs-input mono" value={classLoader} onChange={(e) => setClassLoader(e.target.value)} placeholder="如 6bc7c054" spellCheck={false} /></label>
          </div>
          <div className="hot-callout"><AlertTriangle size={14} /><div><b>热更新有风险</b><span>retransform 条目会持续生效，需在完成后删除条目并重新触发；redefine 不能增删字段/方法、原类不可恢复且 reset 无效，并与 watch/trace/jad/tt 冲突。默认使用 retransform。</span></div></div>
          <div className="obs-form-actions"><button type="button" className="btn btn-primary" onClick={() => setStep(2)}>下一步：反编译与备份</button></div>
        </section>
      ) : null}

      {step === 2 ? (
        <div className="hot-grid">
          <section className="card obs-form hot-card">
            <div className="obs-form-head"><h2><Code2 size={15} /> 第 2 步 · 反编译原始源码</h2><button type="button" className="btn btn-sm" disabled={jadLoading || !connected} onClick={() => void loadJad()}>{jadLoading ? <RefreshCw size={12} className="spin" /> : <RefreshCw size={12} />} {jadLoading ? '反编译中…' : '重新反编译'}</button></div>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{buildJadCommand(className, '', classLoader, true)}</code></div>
            {jadError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {jadError}</div> : null}
            {jad ? <pre className="obs-pre hot-jad-pre">{jad}</pre> : <div className="obs-note">正在加载反编译源码（jad --source-only）。</div>}
          </section>
          <section className="card obs-form hot-card">
            <div className="obs-form-head"><h2><History size={15} /> 备份当前字节码（dump）</h2></div>
            <label className="obs-field"><span>输出目录 <i>-d</i></span><input className="obs-input mono" value={dumpDir} onChange={(e) => setDumpDir(e.target.value)} placeholder="arthas-output/dump" /></label>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{buildDumpCommand(className, dumpDir, classLoader)}</code></div>
            <button type="button" className="btn btn-primary" disabled={dumpLoading || !connected} onClick={() => void runDump()}>{dumpLoading ? <RefreshCw size={14} className="spin" /> : <History size={14} />} {dumpLoading ? '备份中…' : '备份当前字节码'}</button>
            {dumpError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {dumpError}</div> : null}
            {dumped.length > 0 ? (
              <div className="hot-dump-list">
                {dumped.map((f) => (
                  <div className="hot-dump-item" key={f.location}><div><b className="mono">{f.name}</b><span className="mono">{f.location}</span></div><button type="button" className="btn btn-sm" onClick={() => pickPath(f.location)}>用作应用路径</button></div>
                ))}
              </div>
            ) : null}
            <div className="obs-form-actions"><button type="button" className="btn" onClick={() => setStep(1)}>上一步</button><button type="button" className="btn btn-primary" onClick={() => setStep(3)}>下一步：编译</button></div>
          </section>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="hot-grid">
          <section className="card obs-form hot-card">
            <div className="obs-form-head"><h2><Upload size={15} /> 第 3 步 · 编译 mc（或使用现有 .class）</h2></div>
            <label className="obs-field"><span>Java 源码路径 <i>sourcefiles（目标 JVM 可访问）</i></span><textarea className="obs-input mono hot-textarea" rows={3} value={mcSource} onChange={(e) => setMcSource(e.target.value)} placeholder="例如 E:/work/HotfixTarget.java 或 /tmp/HotfixTarget.java" spellCheck={false} /></label>
            <label className="obs-field"><span>输出目录 <i>-d</i></span><input className="obs-input mono" value={mcOutDir} onChange={(e) => setMcOutDir(e.target.value)} placeholder="arthas-output/mc" /></label>
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{buildMcCommand({ sources: mcSource, outputDir: mcOutDir, classLoader })}</code></div>
            <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={mcLoading || !connected} onClick={() => void runMc()}>{mcLoading ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {mcLoading ? '编译中…' : '执行 mc 编译'}</button><button type="button" className="btn" onClick={() => { if (jad) setMcSource(jad); }} disabled={!jad} title="把上一步反编译源码填入输入框（通常需要先保存为 .java 文件并修正路径）">填入反编译源码</button></div>
            {mcError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {mcError}</div> : null}
            {mcResult ? (mcResult.files.length > 0 ? (
              <div className="hot-mc-result" role="status"><b>编译成功，输出 {mcResult.files.length} 个 class：</b>{mcResult.files.map((f) => (<div className="hot-dump-item" key={f}><span className="mono">{f}</span><button type="button" className="btn btn-sm" onClick={() => pickPath(f)}>设为应用路径</button></div>))}</div>
            ) : <div className="obs-note">{mcResult.message || 'mc 已执行，未返回输出文件。'}</div>) : null}
          </section>
          <section className="card obs-form hot-card">
            <div className="obs-form-head"><h2><ShieldAlert size={15} /> 应用路径（.class 文件）</h2></div>
            <label className="obs-field"><span>待应用 .class 路径 <i>目标 JVM 可访问</i></span><input className="obs-input mono" value={applyPath} onChange={(e) => setApplyPath(e.target.value)} placeholder="mc 输出路径或 dump 的原始字节码路径" spellCheck={false} /></label>
            <div className="obs-note">本地 Attach 时可直接使用 mc 输出路径或 dump 备份路径；远程目标需先把 .class 放到目标端并填写目标端路径。</div>
            <div className="obs-form-actions"><button type="button" className="btn" onClick={() => setStep(2)}>上一步</button><button type="button" className="btn btn-primary" onClick={() => setStep(4)}>下一步：校验与应用</button></div>
          </section>
        </div>
      ) : null}

      {step === 4 ? (
        <>
          <div className="hot-grid">
            <section className="card obs-form hot-card">
              <div className="obs-form-head"><h2><ShieldAlert size={15} /> 第 4 步 · 校验确认并应用</h2></div>
              <div className="obs-note">将作用到 <code className="mono">{className || '（未填写目标类）'}</code> · ClassLoader <code className="mono">{classLoader || '默认'}</code>；应用前请确认类名一致、未增删字段/方法，并了解 redefine 与原类的限制。</div>
              <div className="obs-seg" role="tablist" aria-label="应用方式">
                <button type="button" role="tab" aria-selected={applyMode === 'retransform'} className={applyMode === 'retransform' ? 'is-active' : ''} onClick={() => setApplyMode('retransform')}>retransform（推荐）</button>
                <button type="button" role="tab" aria-selected={applyMode === 'redefine'} className={applyMode === 'redefine' ? 'is-active' : ''} onClick={() => setApplyMode('redefine')}>redefine（高风险备选）</button>
              </div>
              <label className="obs-field"><span>应用路径 <i>.class 文件路径</i></span><input className="obs-input mono" value={applyPath} onChange={(e) => setApplyPath(e.target.value)} placeholder="先在第 2/3 步得到路径" spellCheck={false} /></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{applyMode === 'retransform' ? buildRetransformApplyCommand({ classLoader, classPaths: normalizePath(applyPath) }) : buildRedefineCommand({ classLoader, classPaths: normalizePath(applyPath) })}</code></div>
              <div className="obs-warn"><AlertTriangle size={13} /> {applyMode === 'retransform' ? 'retransform 会按类名重新转换并保留增强条目，完成后请在下方条目表删除条目（retransform -d）或 --deleteAll，并用 --classPattern 重新触发以彻底消除影响。' : 'redefine 不能增删字段/方法，原类不可恢复，reset 无效，且与 watch/trace/jad/tt 冲突；仅在确认无其他增强观测时使用。'}</div>
              <div className="obs-form-actions">
                <button type="button" className="btn" onClick={() => setStep(3)}>上一步</button>
                <button type="button" className="btn btn-primary" disabled={applyBusy || !connected || !applyPath.trim()} onClick={() => { setConfirmName(''); setApplyError(null); setConfirmOpen(true); }}><Play size={14} /> {applyBusy ? '应用中…' : applyMode === 'retransform' ? '应用 retransform' : '应用 redefine'}</button>
              </div>
              {applyError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {applyError}</div> : null}
              {applyMessage ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{applyMessage}</span></div> : null}
              {redefineResult ? (
                <div className="obs-note">redefine 结果：redefinedClasses = {redefineResult.classes.join(', ') || '—'} · redefinitionCount = {redefineResult.count ?? '—'} · 时间 {new Date().toLocaleTimeString()}。等效命令：{buildRedefineCommand({ classLoader, classPaths: applyPath })}</div>
              ) : null}
              {lastApplyMode ? <div className="obs-note">上次应用方式：{lastApplyMode}；验证建议：用终端执行 <code>jad --source-only {className}</code> 或观察业务行为，确认后再决定回滚。</div> : null}
            </section>

            <section className="card obs-form hot-card">
              <div className="obs-form-head"><h2><RotateCcw size={15} /> 条目管理与回滚</h2><button type="button" className="btn btn-sm" disabled={entryLoading || !connected} onClick={() => void loadEntries()}>{entryLoading ? <RefreshCw size={12} className="spin" /> : <RefreshCw size={12} />} 刷新条目</button></div>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">retransform -l</code></div>
              {entryError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {entryError}</div> : null}
              {entryMessage ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{entryMessage}</span></div> : null}
              {entries.length === 0 ? (
                <div className="obs-note">当前没有 retransform 增强条目；应用 retransform 后会出现在这里。</div>
              ) : (
                <div className="classes-table-wrap">
                  <table className="classes-table">
                    <thead><tr><th>ID</th><th>类名</th><th>Hash</th><th>转换次数</th><th>操作</th></tr></thead>
                    <tbody>
                      {entries.map((e) => (
                        <tr key={(e.id ?? e.className) + ':' + e.hashCode}>
                          <td className="mono">{e.id ?? '—'}</td>
                          <td className="mono classes-break">{e.className || '—'}</td>
                          <td className="mono">{e.hashCode || '—'}</td>
                          <td className="mono">{e.transformCount ?? '—'}</td>
                          <td><button type="button" className="btn btn-sm btn-danger-soft" disabled={e.id == null} onClick={() => void deleteEntry(e.id)}><Trash2 size={11} /> 删除条目</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="obs-form-actions">
                <button type="button" className="btn btn-sm" onClick={() => void triggerAgain()} disabled={!connected || !className.trim()} title="retransform --classPattern <class> 重新触发">按 --classPattern 重新触发</button>
                <button type="button" className="btn btn-sm btn-danger-soft" onClick={() => void deleteAllEntries()} disabled={!connected || entries.length === 0}><Trash2 size={12} /> 清空全部条目（--deleteAll）</button>
                <button type="button" className="btn btn-sm btn-danger-soft" onClick={() => setResetConfirmOpen(true)} disabled={!connected} title="reset 会还原所有/匹配的增强类，影响其他客户端正在进行的观测"><RotateCcw size={12} /> 停止并复位增强类（reset）</button>
              </div>
              {resetError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {resetError}</div> : null}
              {resetResult ? (
                <div className="obs-note">reset 结果：classCount={resetResult.classCount} · methodCount={resetResult.methodCount} · listenerId={resetResult.listenerId} · cost={resetResult.cost}ms。</div>
              ) : null}
              <div className="obs-note">回滚步骤：先在条目表删除对应 retransform 条目（或 --deleteAll），再点击“按 --classPattern 重新触发”恢复原始字节码；redefine 无法通过 reset 回滚，需重新加载原始 .class。</div>
            </section>
          </div>
        </>
      ) : null}

      {confirmOpen ? (
        <div className="overlay obs-confirm-overlay" role="presentation" onMouseDown={() => setConfirmOpen(false)}>
          <form className="card obs-confirm" role="dialog" aria-modal="true" aria-label="确认应用字节码更新" onSubmit={submitConfirm} onMouseDown={(e) => e.stopPropagation()}>
            <h3><ShieldAlert size={16} /> 确认应用 {applyMode === 'retransform' ? 'retransform' : 'redefine'}？</h3>
            <p>目标类：<code className="mono">{className}</code><br />ClassLoader：<code className="mono">{classLoader || '默认'}</code><br />应用方式：<b>{applyMode === 'retransform' ? 'retransform（推荐，可通过删除条目回滚）' : 'redefine（不可恢复，reset 无效）'}</b></p>
            <div className="obs-preview"><span className="obs-preview-label">将执行命令</span><code className="obs-preview-cmd">{applyMode === 'retransform' ? buildRetransformApplyCommand({ classLoader, classPaths: normalizePath(applyPath) }) : buildRedefineCommand({ classLoader, classPaths: normalizePath(applyPath) })}</code></div>
            <label className="obs-field"><span>请输入类简名 <code>{shortName(className)}</code> 确认</span><input className="obs-input mono" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={shortName(className)} spellCheck={false} autoFocus /></label>
            <div className="obs-confirm-actions">
              <button type="button" className="btn btn-sm" onClick={() => setConfirmOpen(false)}>取消</button>
              <button type="submit" className="btn btn-sm btn-danger" disabled={confirmName.trim() !== shortName(className) || applyBusy}>{applyBusy ? '应用中…' : '确认应用'}</button>
            </div>
          </form>
        </div>
      ) : null}

      {resetConfirmOpen ? (
        <div className="overlay obs-confirm-overlay" role="presentation" onMouseDown={() => setResetConfirmOpen(false)}>
          <div className="card obs-confirm" role="dialog" aria-modal="true" aria-label="确认复位增强类" onMouseDown={(e) => e.stopPropagation()}>
            <h3><AlertTriangle size={16} /> 停止并复位增强类（reset）？</h3>
            <p>将执行等效命令 <code>reset</code>，还原所有/匹配的增强类。此操作会影响所有客户端正在进行的 watch/trace/stack/monitor/tt/line 观测，且不会回滚 redefine。</p>
            <div className="obs-confirm-actions">
              <button type="button" className="btn btn-sm" onClick={() => setResetConfirmOpen(false)}>取消</button>
              <button type="button" className="btn btn-sm btn-danger" disabled={resetBusy} onClick={() => void doReset()}>{resetBusy ? '复位中…' : '确认 reset'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function shortName(name: string): string {
  const trimmed = name.trim();
  const idx = trimmed.lastIndexOf('.');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/** Arthas parses file paths as command tokens; Windows backslashes must be normalized to forward slashes. */
function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/');
}
