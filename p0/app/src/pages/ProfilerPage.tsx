import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Flame, MonitorCheck, Play, RefreshCw, Square, Stethoscope } from 'lucide-react';
import { arthasExec, errorMessage, getArthasArtifact } from '../lib/arthas';
import {
  buildJfrCommand, buildProfilerStartCommand, buildProfilerStatusCommand, buildProfilerStopCommand,
  buildFlameTree, defaultJfrForm, defaultProfilerForm, execFailureMessage, flattenFlameNodes, parseCollapsed, parseJfrOutput, parseMarkdownHotspots,
  readJfrEvents, type JfrForm, type JfrOutput, type JfrRecording, type ProfilerForm, type ProfilerFormat
} from '../lib/p4';
import { downloadText } from '../lib/observation';
import { useConnection } from '../state/ConnectionContext';
import { useTasks } from '../state/TaskContext';

type P4Tab = 'jfr' | 'profiler';

const JFR_FORMATS = ['(不指定，使用默认)', 'profile', 'default'] as const;
const PROFILER_EVENTS = ['cpu', 'wall', 'alloc', 'lock', 'cache-misses', 'itimer', 'ctimer'] as const;
const PROFILER_FORMATS: { value: ProfilerFormat; label: string }[] = [
  { value: 'html', label: 'html（交互式 HTML 报告）' },
  { value: 'flamegraph', label: 'flamegraph（火焰图 SVG）' },
  { value: 'collapsed', label: 'collapsed（折叠栈，内置火焰图）' },
  { value: 'tree', label: 'tree（调用树文本）' },
  { value: 'flat', label: 'flat（热点方法列表）' },
  { value: 'traces', label: 'traces（调用轨迹）' },
  { value: 'md', label: 'md（Markdown 报告）' },
  { value: 'jfr', label: 'jfr（JFR 格式）' }
];

function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/');
}

function baseName(path: string): string {
  const clean = normalizePath(path);
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export default function ProfilerPage() {
  const { connection } = useConnection();
  const { startTask } = useTasks();
  const connected = connection.status === 'connected';
  const [tab, setTab] = useState<P4Tab>('jfr');

  // JFR state
  const [jfrForm, setJfrForm] = useState<JfrForm>(defaultJfrForm);
  const [recordings, setRecordings] = useState<JfrRecording[]>([]);
  const [jfrBusy, setJfrBusy] = useState<string | null>(null);
  const [jfrError, setJfrError] = useState<string | null>(null);
  const [jfrMessage, setJfrMessage] = useState<string | null>(null);
  const [jfrOutput, setJfrOutput] = useState<JfrOutput | null>(null);
  const [jfrStatusNote, setJfrStatusNote] = useState<string | null>(null);
  const [jfrDownloads, setJfrDownloads] = useState<{ file: string; size: number | null; error: string | null } | null>(null);

  // Profiler state
  const [profForm, setProfForm] = useState<ProfilerForm>(defaultProfilerForm);
  const [profBusy, setProfBusy] = useState<string | null>(null);
  const [profError, setProfError] = useState<string | null>(null);
  const [profMessage, setProfMessage] = useState<string | null>(null);
  const [profStatusLines, setProfStatusLines] = useState<string[]>([]);
  const [profSupported, setProfSupported] = useState<boolean | null>(null);
  const [profStopOutput, setProfStopOutput] = useState<string | null>(null);
  const [profReportKind, setProfReportKind] = useState<'flame' | 'md' | 'text'>('text');
  const [flameText, setFlameText] = useState<string | null>(null);
  const [reportText, setReportText] = useState<string | null>(null);

  const jfrCmd = useMemo(() => buildJfrCommand(jfrForm), [jfrForm]);
  const profStartCmd = useMemo(() => buildProfilerStartCommand(profForm), [profForm]);
  const profStopCmd = useMemo(() => buildProfilerStopCommand(profForm), [profForm]);
  const flameTree = useMemo(() => {
    if (!flameText) return null;
    const frames = parseCollapsed(flameText);
    if (frames.length === 0) return null;
    return buildFlameTree(frames);
  }, [flameText]);
  const flameRows = useMemo(() => (flameTree ? flattenFlameNodes(flameTree, 260) : []), [flameTree]);
  const mdHotspots = useMemo(() => (profReportKind === 'md' && reportText ? parseMarkdownHotspots(reportText) : []), [profReportKind, reportText]);

  const runExec = async (label: string, command: string, onResult: (outcome: Awaited<ReturnType<typeof arthasExec>>) => void) => {
    setJfrError(null);
    if (!connected) { setJfrError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setJfrBusy(label);
    try {
      const outcome = await arthasExec(connection.baseUrl, command, 20000);
      onResult(outcome);
    } catch (e) { setJfrError(errorMessage(e)); }
    finally { setJfrBusy(null); }
  };

  const refreshJfr = () => {
    setJfrStatusNote(null);
    void runExec('status', 'jfr status', (outcome) => {
      const failure = execFailureMessage(outcome.results);
      const out = readJfrEvents(outcome.results);
      if (failure) {
        setRecordings([]);
        setJfrStatusNote(failure);
      } else {
        setRecordings(out.recordings);
        setJfrOutput(out);
      }
    });
  };

  const runJfrAction = (action: 'start' | 'dump' | 'stop') => {
    setJfrError(null);
    setJfrMessage(null);
    setJfrDownloads(null);
    const form = { ...jfrForm, action };
    if (action !== 'start' && !form.recordingId.trim()) { setJfrError('请填写 Recording ID（可先点击“刷新记录”查看当前活跃 recording）。'); return; }
    if (form.filename.trim() && action !== 'stop') {
      setJfrForm({ ...jfrForm, filename: normalizePath(jfrForm.filename) });
    }
    const command = buildJfrCommand({ ...jfrForm, action });
    void runExec(action, command, (outcome) => {
      const failure = execFailureMessage(outcome.results);
      if (failure) { setJfrError(failure); return; }
      const out = readJfrEvents(outcome.results);
      setJfrOutput(out);
      if (action === 'start') {
        setJfrMessage('已启动录制' + (out.startedId != null ? ' #' + out.startedId : '') + (out.outputFile ? ' → ' + out.outputFile : '') + '；已存入活跃记录列表。');
        if (out.startedId != null) setJfrForm((f) => ({ ...f, recordingId: String(out.startedId) }));
      } else if (action === 'dump') {
        setJfrMessage('已 dump 录制 ' + (out.stoppedId ?? form.recordingId) + (out.outputFile ? ' → ' + out.outputFile : '') + '。');
      } else {
        setJfrMessage('已停止录制 ' + (out.stoppedId ?? form.recordingId) + (out.outputFile ? ' → ' + out.outputFile : '') + '。');
        if (out.outputFile) setJfrForm((f) => ({ ...f, filename: normalizePath(out.outputFile as string) }));
      }
      refreshJfr();
    });
  };

  const fetchJfrFile = async (file: string) => {
    setJfrError(null);
    setJfrDownloads(null);
    if (!connected) { setJfrError('尚未连接 Arthas。'); return; }
    const normalized = normalizePath(file);
    const outputPrefix = 'arthas-output/';
    if (!normalized.startsWith(outputPrefix)) {
      setJfrDownloads({ file: normalized, size: null, error: '文件不在 arthas-output/ 目录下，无法通过 HTTP 静态目录获取；请复制该路径并在目标主机上取文件。' });
      return;
    }
    const name = normalized.slice(outputPrefix.length);
    if (!name || name.includes('/')) { setJfrDownloads({ file: normalized, size: null, error: '暂不支持嵌套子目录下载。' }); return; }
    setJfrBusy('fetch');
    try {
      const artifact = await getArthasArtifact(connection.baseUrl, normalized);
      if (artifact.status === 404) { setJfrDownloads({ file: normalized, size: null, error: 'HTTP 404：文件尚未生成或不在 arthas-output 目录。' }); return; }
      if (artifact.status < 200 || artifact.status >= 300) { setJfrDownloads({ file: normalized, size: null, error: 'HTTP ' + artifact.status + '，无法获取文件。' }); return; }
      if (artifact.size === 0) { setJfrDownloads({ file: normalized, size: 0, error: '文件大小为 0 字节（录制未结束或尚未写入），请先 stop 或 dump。' }); return; }
      const binary = atob(artifact.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: artifact.contentType || 'application/octet-stream' });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 2000);
      setJfrDownloads({ file: normalized, size: artifact.size, error: null });
    } catch (e) {
      setJfrDownloads({ file: normalized, size: null, error: errorMessage(e) });
    } finally { setJfrBusy(null); }
  };

  const runProfilerCheck = async () => {
    setProfError(null);
    if (!connected) { setProfError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setProfBusy('check');
    try {
      const outcome = await arthasExec(connection.baseUrl, buildProfilerStatusCommand(), 10000);
      const failure = execFailureMessage(outcome.results);
      if (failure) { setProfSupported(false); setProfStatusLines([failure]); setProfError(failure); }
      else { setProfSupported(true); setProfStatusLines((outcome.results.filter((e) => e.type === 'profiler').map((e) => JSON.stringify(e))).slice(0, 3)); }
    } catch (e) { setProfError(errorMessage(e)); }
    finally { setProfBusy(null); }
  };

  const runProfilerStart = async () => {
    setProfError(null);
    if (!connected) { setProfError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setProfBusy('start');
    setProfMessage(null);
    try {
      const outcome = await arthasExec(connection.baseUrl, profStartCmd, 15000);
      const failure = execFailureMessage(outcome.results);
      if (failure) { setProfSupported(false); setProfStatusLines([failure]); setProfError(failure); return; }
      setProfSupported(true);
      setProfMessage('已提交：' + profStartCmd);
    } catch (e) { setProfError(errorMessage(e)); }
    finally { setProfBusy(null); }
  };

  const runProfilerStop = async (formatOverride?: ProfilerFormat) => {
    setProfError(null);
    if (!connected) { setProfError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    const form = formatOverride ? { ...profForm, format: formatOverride } : profForm;
    const command = buildProfilerStopCommand(form);
    setProfBusy('stop');
    setProfMessage(null);
    try {
      const outcome = await arthasExec(connection.baseUrl, command, 30000);
      const failure = execFailureMessage(outcome.results);
      if (failure) { setProfSupported(false); setProfStatusLines([failure]); setProfError(failure); return; }
      setProfSupported(true);
      const texts = outcome.results.filter((e) => e.type === 'profiler' || e.type === 'message' || e.type === 'status').map((e) => {
        if (e.type === 'profiler') {
          if (typeof e.value === 'string') return e.value;
          if (typeof e.result === 'string') return e.result;
          return JSON.stringify(e).slice(0, 4000);
        }
        if (typeof e.message === 'string' && !e.message.toLowerCase().startsWith('welcome')) return e.message;
        return '';
      }).filter(Boolean);
      const text = texts.join('\n');
      setProfStopOutput(text);
      setProfMessage('已执行：' + command + '（返回 ' + outcome.results.length + ' 个事件）。');
      if (form.format === 'collapsed') { setFlameText(text); setProfReportKind('flame'); }
      else if (form.format === 'md') { setReportText(text); setProfReportKind('md'); }
      else setProfReportKind('text');
    } catch (e) { setProfError(errorMessage(e)); }
    finally { setProfBusy(null); }
  };

  const downloadReport = () => {
    const text = profReportKind === 'flame' || profReportKind === 'md' ? (reportText ?? flameText ?? profStopOutput ?? '') : (profStopOutput ?? '');
    downloadText(baseName(profForm.file) || 'profiler-report.txt', text, 'text/plain');
  };

  const startProfileTask = () => {
    startTask({ kind: 'profiler', title: 'profiler start -e ' + (profForm.event || 'cpu'), command: profStartCmd, page: 'profiler', ttlSeconds: 300 });
  };

  return (
    <div className="page profiler-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">PERFORMANCE · JFR 记录管理与 Profiler 性能分析</div>
          <h1>性能分析 <span className="h1-sub">jfr · profiler</span></h1>
          <p className="page-lead">JFR 记录（start / status / dump / stop）与 AsyncProfiler 采集（start / status / stop）。结果与错误都来自当前 Arthas 连接的真实返回，不伪造采样数据。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="obs-seg p4-tabs" role="tablist" aria-label="性能分析视图">
        <button type="button" role="tab" aria-selected={tab === 'jfr'} className={tab === 'jfr' ? 'is-active' : ''} onClick={() => setTab('jfr')}><MonitorCheck size={13} /> JFR 记录</button>
        <button type="button" role="tab" aria-selected={tab === 'profiler'} className={tab === 'profiler' ? 'is-active' : ''} onClick={() => setTab('profiler')}><Flame size={13} /> Profiler</button>
      </div>

      {tab === 'jfr' ? (
        <div className="p4-layout">
          <section className="card obs-form p4-form">
            <div className="obs-form-head"><h2><MonitorCheck size={15} /> JFR 记录</h2><span className="obs-form-phase">jfr</span></div>
            <div className="p4-mode-row">
              {(['start', 'dump', 'stop'] as const).map((actn) => (
                <button type="button" key={actn} className={'hot-step' + (jfrForm.action === actn ? ' is-active' : '')} onClick={() => setJfrForm({ ...jfrForm, action: actn })}><span className="hot-step-n">{actn === 'start' ? '1' : actn === 'dump' ? '2' : '3'}</span><span>{actn === 'start' ? '启动 start' : actn === 'dump' ? '快照 dump' : '停止 stop'}</span></button>
              ))}
            </div>
            {jfrForm.action === 'start' ? (
              <>
                <div className="obs-field-grid">
                  <label className="obs-field"><span>名称 <i>-n</i></span><input className="obs-input mono" value={jfrForm.name} onChange={(e) => setJfrForm({ ...jfrForm, name: e.target.value })} placeholder="arthas-rec" /></label>
                  <label className="obs-field"><span>时长 <i>--duration</i></span><input className="obs-input mono" value={jfrForm.duration} onChange={(e) => setJfrForm({ ...jfrForm, duration: e.target.value })} placeholder="60s" /></label>
                </div>
                <label className="obs-field"><span>输出文件 <i>-f（相对路径位于目标工作目录）</i></span><input className="obs-input mono" value={jfrForm.filename} onChange={(e) => setJfrForm({ ...jfrForm, filename: e.target.value })} placeholder="arthas-output/arthas-rec.jfr" /></label>
                <div className="obs-field-grid obs-grid-4">
                  <label className="obs-field"><span>延迟 <i>-d</i></span><input className="obs-input mono" value={jfrForm.delay} onChange={(e) => setJfrForm({ ...jfrForm, delay: e.target.value })} placeholder="如 5s" /></label>
                  <label className="obs-field"><span>配置 <i>-s</i></span><select className="select obs-input" value={jfrForm.settings} onChange={(e) => setJfrForm({ ...jfrForm, settings: e.target.value })}><option value="">(不指定，使用默认)</option><option value="profile">profile</option><option value="default">default</option></select></label>
                  <label className="obs-field"><span>maxage</span><input className="obs-input mono" value={jfrForm.maxage} onChange={(e) => setJfrForm({ ...jfrForm, maxage: e.target.value })} placeholder="如 60m" /></label>
                  <label className="obs-field"><span>maxsize</span><input className="obs-input mono" value={jfrForm.maxsize} onChange={(e) => setJfrForm({ ...jfrForm, maxsize: e.target.value })} placeholder="如 250MB" /></label>
                </div>
                <label className={'obs-toggle' + (jfrForm.dumpOnExit ? ' is-on' : '')}><input type="checkbox" checked={jfrForm.dumpOnExit} onChange={(e) => setJfrForm({ ...jfrForm, dumpOnExit: e.target.checked })} /><span>--dumponexit JVM 退出时写出</span></label>
              </>
            ) : (
              <div className="obs-field-grid">
                <label className="obs-field"><span>Recording ID <i>-r</i></span><input className="obs-input mono" value={jfrForm.recordingId} onChange={(e) => setJfrForm({ ...jfrForm, recordingId: e.target.value })} placeholder="从活跃记录列表获取" /></label>
                <label className="obs-field"><span>输出文件 <i>-f</i></span><input className="obs-input mono" value={jfrForm.filename} onChange={(e) => setJfrForm({ ...jfrForm, filename: e.target.value })} placeholder="arthas-output/arthas-rec.jfr" /></label>
              </div>
            )}
            <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{jfrCmd}</code></div>
            <div className="obs-form-actions">
              <button type="button" className="btn btn-primary" disabled={jfrBusy != null || !connected} onClick={() => runJfrAction(jfrForm.action)}>{jfrBusy ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} {jfrBusy === jfrForm.action ? '执行中…' : jfrForm.action === 'start' ? '启动 JFR 录制' : jfrForm.action === 'dump' ? 'dump 快照' : '停止录制'}</button>
              <button type="button" className="btn" disabled={jfrBusy != null || !connected} onClick={refreshJfr}>{jfrBusy === 'status' ? <RefreshCw size={12} className="spin" /> : <RefreshCw size={12} />} 刷新记录</button>
            </div>
            {jfrError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {jfrError}</div> : null}
            {jfrMessage ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{jfrMessage}</span></div> : null}
            <div className="obs-note">JFR 需要 JDK 8u262+ / JDK 11+；录制文件可用 JMC 或 jfr 工具打开。若输出到 <code>arthas-output/</code>，可在右侧尝试下载（录制中的文件可能为 0 字节，先 stop/dump）。</div>
          </section>

          <div className="p4-results">
            <section className="card p4-card">
              <div className="obs-card-head"><h3><MonitorCheck size={15} /> 活跃录制</h3><span className="mono">{recordings.length} 条</span></div>
              {jfrStatusNote ? <div className="obs-note">{jfrStatusNote}（点击“刷新记录”重新查询；这是新录制为空时的正常提示。）</div> : null}
              {recordings.length === 0 && !jfrStatusNote ? <div className="obs-note">还没有活跃 JFR 记录。选择 start 并点击“启动 JFR 录制”，然后刷新记录。</div> : null}
              {recordings.length > 0 ? (
                <div className="classes-table-wrap">
                  <table className="classes-table">
                    <thead><tr><th>ID</th><th>名称</th><th>时长</th><th>状态</th><th>操作</th></tr></thead>
                    <tbody>
                      {recordings.map((r) => (
                        <tr key={r.id ?? r.name}>
                          <td className="mono">{r.id ?? '—'}</td>
                          <td className="mono">{r.name}</td>
                          <td className="mono">{r.duration || '—'}</td>
                          <td>{r.state ? <span className="obs-ap">{r.state}</span> : '—'}</td>
                          <td><div className="tt-row-actions">
                            <button type="button" className="btn btn-sm" disabled={!connected || jfrBusy != null} onClick={() => { setJfrForm({ ...jfrForm, action: 'dump', recordingId: r.id != null ? String(r.id) : jfrForm.recordingId }); }}>填入 dump</button>
                            <button type="button" className="btn btn-sm btn-danger-soft" disabled={!connected || jfrBusy != null} onClick={() => { setJfrForm({ ...jfrForm, action: 'stop', recordingId: r.id != null ? String(r.id) : jfrForm.recordingId }); }}>填入 stop</button>
                          </div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {jfrOutput && jfrOutput.output ? (
                <details className="obs-raw" open><summary>最近一次 jfr 输出</summary><pre>{jfrOutput.output}</pre></details>
              ) : null}
            </section>

            <section className="card p4-card">
              <div className="obs-card-head"><h3><Download size={15} /> 输出文件</h3><span className="mono">arthas-output/ 静态下载</span></div>
              <div className="runtime-heapdump-row">
                <input className="obs-input mono runtime-heapdump-file" value={jfrForm.filename} onChange={(e) => setJfrForm({ ...jfrForm, filename: e.target.value })} placeholder="arthas-output/xxx.jfr" aria-label="下载文件路径" />
                <button type="button" className="btn btn-primary" disabled={!connected || jfrBusy != null || !jfrForm.filename.trim()} onClick={() => void fetchJfrFile(jfrForm.filename)}>{jfrBusy === 'fetch' ? <RefreshCw size={14} className="spin" /> : <Download size={14} />} {jfrBusy === 'fetch' ? '获取中…' : '获取并下载 .jfr'}</button>
              </div>
              <div className="obs-note">仅 <code>arthas-output/</code> 下的文件可通过 8563 的静态目录获取；stop 后 Arthas 会把输出路径回填到上方输入框。</div>
              {jfrDownloads ? (
                jfrDownloads.error ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {jfrDownloads.error}</div> : <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>已下载 {baseName(jfrDownloads.file)}（{jfrDownloads.size != null ? Math.round(jfrDownloads.size / 1024) + ' KB' : '—'}）。</span></div>
              ) : null}
            </section>
          </div>
        </div>
      ) : null}

      {tab === 'profiler' ? (
        <div className="p4-layout">
          <section className="card obs-form p4-form">
            <div className="obs-form-head"><h2><Flame size={15} /> Profiler 采集</h2><span className="obs-form-phase">async-profiler</span></div>
            <div className="obs-field-grid">
              <label className="obs-field"><span>事件 <i>-e</i></span><input className="obs-input mono" list="profiler-events" value={profForm.event} onChange={(e) => setProfForm({ ...profForm, event: e.target.value })} placeholder="cpu / alloc / lock / wall" /><datalist id="profiler-events">{PROFILER_EVENTS.map((ev) => <option key={ev} value={ev} />)}</datalist></label>
              <label className="obs-field"><span>时长（秒） <i>-d</i></span><input className="obs-input mono" value={profForm.duration} onChange={(e) => setProfForm({ ...profForm, duration: e.target.value })} placeholder="30" /></label>
            </div>
            <div className="obs-field-grid">
              <label className="obs-field"><span>采样间隔 ns <i>-i（可选）</i></span><input className="obs-input mono" value={profForm.interval} onChange={(e) => setProfForm({ ...profForm, interval: e.target.value })} placeholder="默认 10ms=10000000" /></label>
              <label className="obs-field"><span>输出格式 <i>-o / --format</i></span><select className="select obs-input" value={profForm.format} onChange={(e) => setProfForm({ ...profForm, format: e.target.value as ProfilerFormat })}>{PROFILER_FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></label>
            </div>
            <label className="obs-field"><span>输出文件 <i>-f（默认 arthas-output/profiler.html）</i></span><input className="obs-input mono" value={profForm.file} onChange={(e) => setProfForm({ ...profForm, file: e.target.value })} placeholder="arthas-output/profiler.html" /></label>
            <div className="obs-field-grid">
              <label className="obs-field"><span>包含栈 <i>-I（可选 PATTERN）</i></span><input className="obs-input mono" value={profForm.include} onChange={(e) => setProfForm({ ...profForm, include: e.target.value })} placeholder="java/*" /></label>
              <label className="obs-field"><span>排除栈 <i>-X（可选 PATTERN）</i></span><input className="obs-input mono" value={profForm.exclude} onChange={(e) => setProfForm({ ...profForm, exclude: e.target.value })} placeholder="*Unsafe.park*" /></label>
            </div>
            <div className="obs-check-row">
              <label className={'obs-toggle' + (profForm.threads ? ' is-on' : '')}><input type="checkbox" checked={profForm.threads} onChange={(e) => setProfForm({ ...profForm, threads: e.target.checked })} /><span>-t 分线程</span></label>
              <label className={'obs-toggle' + (profForm.allUser ? ' is-on' : '')}><input type="checkbox" checked={profForm.allUser} onChange={(e) => setProfForm({ ...profForm, allUser: e.target.checked })} /><span>--all-user</span></label>
              <label className={'obs-toggle' + (profForm.norm ? ' is-on' : '')}><input type="checkbox" checked={profForm.norm} onChange={(e) => setProfForm({ ...profForm, norm: e.target.checked })} /><span>--norm</span></label>
              <label className={'obs-toggle' + (profForm.simple ? ' is-on' : '')}><input type="checkbox" checked={profForm.simple} onChange={(e) => setProfForm({ ...profForm, simple: e.target.checked })} /><span>-s 简名</span></label>
              <label className={'obs-toggle' + (profForm.total ? ' is-on' : '')}><input type="checkbox" checked={profForm.total} onChange={(e) => setProfForm({ ...profForm, total: e.target.checked })} /><span>--total</span></label>
            </div>
            <label className="obs-field"><span>标题 <i>--title</i></span><input className="obs-input mono" value={profForm.title} onChange={(e) => setProfForm({ ...profForm, title: e.target.value })} placeholder="可选" /></label>
            <div className="obs-preview"><span className="obs-preview-label">等效启动命令</span><code className="obs-preview-cmd">{profStartCmd}</code></div>
            <div className="obs-preview"><span className="obs-preview-label">等效停止命令</span><code className="obs-preview-cmd">{profStopCmd}</code></div>
            <div className="obs-form-actions">
              <button type="button" className="btn btn-primary" disabled={profBusy != null || !connected} onClick={() => void runProfilerStart()}>{profBusy === 'start' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 启动采集</button>
              <button type="button" className="btn btn-primary" disabled={profBusy != null || !connected} onClick={() => void runProfilerStop()} title="执行 profiler stop -o <format> -f <file>">{profBusy === 'stop' ? <RefreshCw size={14} className="spin" /> : <Square size={12} />} 停止并生成报告</button>
              <button type="button" className="btn" disabled={profBusy != null || !connected} onClick={() => void runProfilerCheck()}>{profBusy === 'check' ? <RefreshCw size={12} className="spin" /> : <Stethoscope size={12} />} 检查状态</button>
            </div>
            <div className="obs-note">当前目标为 Windows 时 AsyncProfiler 会返回“only support Linux/Mac”限制；这表示目标平台不支持，并非页面错误。Linux/macOS 目标可正常采集并在此渲染 collapsed 火焰图或 Markdown 热点报告。</div>
            {profError ? <div className="obs-error" role="alert"><AlertTriangle size={13} /> {profError}</div> : null}
            {profMessage ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{profMessage}</span></div> : null}
            {profSupported === false ? <div className="obs-warn"><AlertTriangle size={13} /> 当前目标不支持 AsyncProfiler（{profStatusLines[0]?.slice(0, 120)}）。启动/停止与状态检查会显示同样的真实错误。</div> : null}
            {startProfileTask && (
              <div className="obs-note">需要后台持续观察？<button type="button" className="obs-link-btn" onClick={startProfileTask}>在任务中心启动采集会话</button>（TTL 5 分钟，结果可在任务中心停止）。</div>
            )}
          </section>

          <div className="p4-results">
            <section className="card p4-card">
              <div className="obs-card-head"><h3><Stethoscope size={15} /> 采集状态</h3><span className="mono">{profStatusLines.length} 行</span></div>
              {profStatusLines.length === 0 ? <div className="obs-note">点击“检查状态”执行 profiler status。</div> : <pre className="obs-pre">{profStatusLines.join('\n')}</pre>}
            </section>

            <section className="card p4-card">
              <div className="obs-card-head">
                <h3><FileText size={15} /> 结果报告</h3>
                <div className="obs-export">
                  {flameTree ? <button type="button" className={'btn btn-sm' + (profReportKind === 'flame' ? ' btn-primary' : '')} onClick={() => setProfReportKind('flame')}>火焰图</button> : null}
                  {profReportKind === 'md' ? <button type="button" className="btn btn-sm btn-primary" onClick={() => setProfReportKind('md')}>Markdown 热点</button> : null}
                  {profStopOutput ? <button type="button" className="btn btn-sm" onClick={downloadReport}><Download size={12} /> 下载文本</button> : null}
                </div>
              </div>
              {!profStopOutput ? <div className="obs-note">还没有停止输出。点击“停止并生成报告”后，collapsed 格式会渲染为内置火焰图（调用树热力条），md 格式会解析为热点列表；flamegraph/html 等格式请用文件方式查看。</div> : null}
              {profReportKind === 'flame' && flameTree ? (
                <div className="p4-flame">
                  <div className="obs-note">共 {flameTree.total} samples · 根节点至 {flameRows.length} 个展示节点（按 samples 排序）；条形宽度为该节点占总样本比例，颜色越深表示 self 占比越高。</div>
                  <div className="classes-table-wrap p4-flame-scroll">
                    <table className="classes-table p4-flame-table">
                      <thead><tr><th>调用栈帧（depth 缩进）</th><th>Total</th><th>Self</th><th>占比</th></tr></thead>
                      <tbody>
                        {flameRows.map((row, i) => {
                          const pct = flameTree.total > 0 ? (row.node.total / flameTree.total) * 100 : 0;
                          const selfPct = row.node.total > 0 ? (row.node.self / row.node.total) * 100 : 0;
                          return (
                            <tr key={i}>
                              <td className="mono" style={{ paddingLeft: 8 + row.depth * 14 + 'px' }} title={row.path}>{row.node.name}</td>
                              <td className="mono">{row.node.total}</td>
                              <td className="mono">{row.node.self}</td>
                              <td><div className="p4-flame-bar"><i style={{ width: Math.max(1.5, pct) + '%', opacity: 0.35 + selfPct * 0.0065 }} /></div><span className="mono p4-flame-pct">{pct.toFixed(1)}%</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              {profReportKind === 'md' && reportText ? (
                <div className="p4-md">
                  {mdHotspots.length > 0 ? (
                    <div className="classes-table-wrap"><table className="classes-table"><thead><tr><th>方法/热点</th><th>占比</th></tr></thead><tbody>{mdHotspots.map((h, i) => <tr key={i}><td className="mono classes-break">{h.method}</td><td className="mono">{h.pct}</td></tr>)}</tbody></table></div>
                  ) : <div className="obs-note">未能解析为热点表格，以下为原始 Markdown 报告。</div>}
                  <details className="obs-raw"><summary>原始 Markdown 文本</summary><pre>{reportText}</pre></details>
                </div>
              ) : null}
              {profReportKind === 'text' && profStopOutput ? <pre className="obs-pre p4-output">{profStopOutput}</pre> : null}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
