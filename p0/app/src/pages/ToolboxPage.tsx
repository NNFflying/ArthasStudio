import { useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, Copy, FileText, FolderOpen, History, Play, RefreshCw, Scissors, Terminal } from 'lucide-react';
import { arthasExec, errorMessage } from '../lib/arthas';
import {
  buildBase64Command, buildCatCommand, buildEchoCommand, buildGrepCommand, buildTeeCommand, defaultGrepForm, execErrorMessage,
  readHistory, readHelpIndex, readPwd, readTextPayload, type GrepForm, type HelpCommandEntry
} from '../lib/p6';
import { formatMsNumber } from '../lib/format';
import { useConnection } from '../state/ConnectionContext';

type ToolTab = 'base64' | 'cat' | 'echo-tee' | 'grep' | 'pwd' | 'history' | 'help';

const TABS: { id: ToolTab; label: string; icon: typeof Terminal }[] = [
  { id: 'base64', label: 'base64', icon: Scissors },
  { id: 'cat', label: 'cat', icon: FileText },
  { id: 'echo-tee', label: 'echo / tee', icon: Terminal },
  { id: 'grep', label: 'grep', icon: FolderOpen },
  { id: 'pwd', label: 'pwd', icon: FolderOpen },
  { id: 'history', label: 'history', icon: History },
  { id: 'help', label: 'help', icon: BookOpen }
];

export default function ToolboxPage() {
  const { connection } = useConnection();
  const connected = connection.status === 'connected';
  const [tab, setTab] = useState<ToolTab>('base64');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const [outputKind, setOutputKind] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);

  const [b64Mode, setB64Mode] = useState<'encode' | 'decode'>('encode');
  const [b64Input, setB64Input] = useState('');
  const [b64Output, setB64Output] = useState('');
  const [catFile, setCatFile] = useState('');
  const [catEncoding, setCatEncoding] = useState('');
  const [echoMsg, setEchoMsg] = useState('hello-arthas');
  const [teeFile, setTeeFile] = useState('arthas-output/tee.txt');
  const [teeAppend, setTeeAppend] = useState(false);
  const [teePipeline, setTeePipeline] = useState('echo hello-arthas');
  const [grepForm, setGrepForm] = useState<GrepForm>(defaultGrepForm);
  const [history, setHistory] = useState<string[]>([]);
  const [helpIndex, setHelpIndex] = useState<HelpCommandEntry[]>([]);
  const [helpFilter, setHelpFilter] = useState('');

  const filteredHelp = useMemo(() => {
    const kw = helpFilter.trim().toLowerCase();
    if (!kw) return helpIndex;
    return helpIndex.filter((h) => h.name.toLowerCase().includes(kw) || h.summary.toLowerCase().includes(kw));
  }, [helpIndex, helpFilter]);

  const b64Cmd = buildBase64Command(b64Mode, b64Input, b64Output);
  const catCmd = buildCatCommand(catFile, catEncoding);
  const echoCmd = buildEchoCommand(echoMsg);
  const teeCmd = buildTeeCommand(teeFile, teeAppend, teePipeline);
  const grepCmd = buildGrepCommand(grepForm);

  const copy = (text: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      }).catch(() => undefined);
    }
  };

  const run = async (label: string, command: string, onOk: (o: Awaited<ReturnType<typeof arthasExec>>) => void) => {
    setError(null);
    setMessage(null);
    setOutput(null);
    setOutputKind(null);
    if (!connected) { setError('尚未连接 Arthas，请先连接目标 JVM。'); return; }
    setBusy(label);
    const started = Date.now();
    try {
      const outcome = await arthasExec(connection.baseUrl, command, 20000);
      setElapsed(Date.now() - started);
      const failure = execErrorMessage(outcome.results);
      if (failure) { setError(failure); return; }
      onOk(outcome);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const runBase64 = () => run('base64', b64Cmd, (o) => {
    const payload = readTextPayload(o.results);
    if (payload && payload.content) { setOutput(payload.content); setOutputKind(payload.type); setMessage('已执行 ' + b64Cmd + '（返回 ' + payload.content.length + ' 字符）。'); }
    else { setOutput('(base64 未返回文本 content；编码到文件时请检查目标输出文件路径)'); setMessage('已执行 ' + b64Cmd + '。'); }
  });

  const runCat = () => run('cat', catCmd, (o) => {
    const payload = readTextPayload(o.results);
    setOutput(payload ? payload.content : '(cat 未返回 content)');
    setOutputKind(payload?.type ?? null);
    setMessage('已执行 ' + catCmd + '。');
  });

  const runEcho = () => run('echo', echoCmd, (o) => {
    const payload = readTextPayload(o.results);
    setOutput(payload ? payload.content : '(echo 未返回 content)');
    setOutputKind(payload?.type ?? null);
    setMessage('已执行 ' + echoCmd + '。');
  });

  const runTee = () => run('tee', teeCmd, (o) => {
    const payload = readTextPayload(o.results);
    setOutput(payload ? payload.content : '(管道无内容事件)');
    setOutputKind(payload?.type ?? null);
    setMessage('已执行 ' + teeCmd + '。注意：管道写入文件时若目标文件 0 字节（P0 已记录），说明 tee 在 HTTP exec 路径下不可靠。');
  });

  const runGrep = () => run('grep', grepCmd, (o) => {
    const payload = readTextPayload(o.results);
    if (payload) { setOutput(payload.content); setOutputKind(payload.type); }
    else {
      const ev = o.results.find((e) => e.type === 'sysprop' || e.type === 'echo' || e.type === 'cat');
      setOutput(ev ? JSON.stringify(ev, null, 2) : '(未返回可识别的文本/属性事件；P0 记录 grep 经 HTTP exec 只做结构化事件过滤)');
      setOutputKind(ev?.type ?? null);
    }
    setMessage('已执行 ' + grepCmd + '。');
  });

  const runPwd = () => run('pwd', 'pwd', (o) => {
    const dir = readPwd(o.results);
    setOutput(dir ?? '(未返回 workingDir)');
    setOutputKind('pwd');
    setMessage('已执行 pwd。');
  });

  const runHistory = () => run('history', 'history', (o) => {
    const list = readHistory(o.results);
    setHistory(list);
    setMessage('共 ' + list.length + ' 条命令历史（等效命令：history）。');
  });

  const runHelp = () => run('help', 'help', (o) => {
    const list = readHelpIndex(o.results);
    setHelpIndex(list);
    setMessage('help 返回 ' + list.length + ' 条命令（等效命令：help）。静态补齐的 TTY/管道命令见命令目录。');
  });

  return (
    <div className="page toolbox-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">TOOLBOX · 基础命令表单</div>
          <h1>工具箱 <span className="h1-sub">base64 · cat · echo · tee · grep · pwd · history · help</span></h1>
          <p className="page-lead">把终端里常用但容易记错参数的命令做成表单；每项实时显示等效命令，输出与错误都来自真实 Arthas 返回。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="obs-seg config-tabs" role="tablist" aria-label="工具箱视图">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => { setTab(t.id); setError(null); setMessage(null); setOutput(null); }}>
              <Icon size={13} /> {t.label}
            </button>
          );
        })}
      </div>

      {error ? <div className="obs-error" role="alert"><AlertTriangle size={14} /> {error}</div> : null}
      {message ? <div className="obs-banner" role="status"><CheckCircle2 size={14} /><span>{message}</span></div> : null}

      <div className="toolbox-grid">
        <section className="card obs-form p4-form">
          {tab === 'base64' ? (
            <>
              <div className="obs-form-head"><h2><Scissors size={15} /> base64</h2><span className="obs-form-phase">encode / decode</span></div>
              <div className="obs-seg">
                <button type="button" className={b64Mode === 'encode' ? 'is-active' : ''} onClick={() => setB64Mode('encode')}>编码</button>
                <button type="button" className={b64Mode === 'decode' ? 'is-active' : ''} onClick={() => setB64Mode('decode')}>解码 -d</button>
              </div>
              <label className="obs-field"><span>输入文件 <i>-i（目标 JVM 可访问路径）</i></span><input className="obs-input mono" value={b64Input} onChange={(e) => setB64Input(e.target.value)} placeholder="E:/path/input.txt" spellCheck={false} /></label>
              <label className="obs-field"><span>输出文件 <i>-o（可选；不填则返回文本 content）</i></span><input className="obs-input mono" value={b64Output} onChange={(e) => setB64Output(e.target.value)} placeholder="留空返回文本" spellCheck={false} /></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{b64Cmd}</code></div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runBase64}>{busy === 'base64' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 执行 base64</button></div>
            </>
          ) : null}
          {tab === 'cat' ? (
            <>
              <div className="obs-form-head"><h2><FileText size={15} /> cat</h2><span className="obs-form-phase">read file</span></div>
              <label className="obs-field"><span>文件路径 <i>files...</i></span><input className="obs-input mono" value={catFile} onChange={(e) => setCatFile(e.target.value)} placeholder="相对工作目录或绝对路径" spellCheck={false} /></label>
              <label className="obs-field"><span>编码 <i>--encoding（可选）</i></span><input className="obs-input mono" value={catEncoding} onChange={(e) => setCatEncoding(e.target.value)} placeholder="如 UTF-8" spellCheck={false} /></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{catCmd}</code></div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected || !catFile.trim()} onClick={runCat}>{busy === 'cat' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 读取文件</button></div>
            </>
          ) : null}
          {tab === 'echo-tee' ? (
            <>
              <div className="obs-form-head"><h2><Terminal size={15} /> echo / tee</h2><span className="obs-form-phase">pipe</span></div>
              <label className="obs-field"><span>echo 消息</span><input className="obs-input mono" value={echoMsg} onChange={(e) => setEchoMsg(e.target.value)} /></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{echoCmd}</code></div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runEcho}>{busy === 'echo' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 执行 echo</button></div>
              <div className="obs-note">tee 管道（P0 说明：经 HTTP exec 时 tee 目标文件可能为 0 字节）：</div>
              <label className="obs-field"><span>管道前置命令</span><input className="obs-input mono" value={teePipeline} onChange={(e) => setTeePipeline(e.target.value)} placeholder="echo hello-arthas" /></label>
              <label className="obs-field"><span>目标文件</span><input className="obs-input mono" value={teeFile} onChange={(e) => setTeeFile(e.target.value)} placeholder="arthas-output/tee.txt" /></label>
              <label className={'obs-toggle' + (teeAppend ? ' is-on' : '')}><input type="checkbox" checked={teeAppend} onChange={(e) => setTeeAppend(e.target.checked)} /><span>-a 追加</span></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{teeCmd}</code></div>
              <div className="obs-form-actions"><button type="button" className="btn" disabled={busy != null || !connected || !teeFile.trim()} onClick={runTee}>{busy === 'tee' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 执行 tee 管道</button></div>
            </>
          ) : null}
          {tab === 'grep' ? (
            <>
              <div className="obs-form-head"><h2><FolderOpen size={15} /> grep</h2><span className="obs-form-phase">filter</span></div>
              <label className="obs-field"><span>前置命令（管道输入）</span><input className="obs-input mono" value={grepForm.pipeline} onChange={(e) => setGrepForm({ ...grepForm, pipeline: e.target.value })} placeholder="sysprop / cat <file> / …" /></label>
              <label className="obs-field"><span>模式 <i>pattern</i></span><input className="obs-input mono" value={grepForm.pattern} onChange={(e) => setGrepForm({ ...grepForm, pattern: e.target.value })} placeholder="java" /></label>
              <div className="obs-check-row">
                <label className={'obs-toggle' + (grepForm.ignoreCase ? ' is-on' : '')}><input type="checkbox" checked={grepForm.ignoreCase} onChange={(e) => setGrepForm({ ...grepForm, ignoreCase: e.target.checked })} /><span>-i</span></label>
                <label className={'obs-toggle' + (grepForm.invert ? ' is-on' : '')}><input type="checkbox" checked={grepForm.invert} onChange={(e) => setGrepForm({ ...grepForm, invert: e.target.checked })} /><span>-v</span></label>
                <label className={'obs-toggle' + (grepForm.lineNumber ? ' is-on' : '')}><input type="checkbox" checked={grepForm.lineNumber} onChange={(e) => setGrepForm({ ...grepForm, lineNumber: e.target.checked })} /><span>-n</span></label>
                <label className={'obs-toggle' + (grepForm.count ? ' is-on' : '')}><input type="checkbox" checked={grepForm.count} onChange={(e) => setGrepForm({ ...grepForm, count: e.target.checked })} /><span>-c</span></label>
                <label className={'obs-toggle' + (grepForm.regex ? ' is-on' : '')}><input type="checkbox" checked={grepForm.regex} onChange={(e) => setGrepForm({ ...grepForm, regex: e.target.checked })} /><span>-e 正则</span></label>
              </div>
              <label className="obs-field"><span>上下文行数 <i>-C</i></span><input className="obs-input mono" value={grepForm.context} onChange={(e) => setGrepForm({ ...grepForm, context: e.target.value })} placeholder="可选，如 2" /></label>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">{grepCmd}</code></div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected || !grepForm.pattern.trim()} onClick={runGrep}>{busy === 'grep' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 执行 grep</button></div>
            </>
          ) : null}
          {tab === 'pwd' ? (
            <>
              <div className="obs-form-head"><h2><FolderOpen size={15} /> pwd</h2><span className="obs-form-phase">working dir</span></div>
              <div className="obs-note">显示目标 JVM 进程的当前工作目录（相对路径命令的基准）。</div>
              <div className="obs-preview"><span className="obs-preview-label">等效命令</span><code className="obs-preview-cmd">pwd</code></div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runPwd}>{busy === 'pwd' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 读取工作目录</button></div>
            </>
          ) : null}
          {tab === 'history' ? (
            <>
              <div className="obs-form-head"><h2><History size={15} /> history</h2><span className="obs-form-phase">commands</span></div>
              <div className="obs-note">读取当前 Arthas 服务的命令历史（仅当前会话，最多显示最近 200 条）。</div>
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runHistory}>{busy === 'history' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 读取命令历史</button></div>
            </>
          ) : null}
          {tab === 'help' ? (
            <>
              <div className="obs-form-head"><h2><BookOpen size={15} /> help</h2><span className="obs-form-phase">commands index</span></div>
              <input className="obs-input mono" value={helpFilter} onChange={(e) => setHelpFilter(e.target.value)} placeholder="按命令名/摘要筛选" aria-label="筛选 help 命令" />
              <div className="obs-form-actions"><button type="button" className="btn btn-primary" disabled={busy != null || !connected} onClick={runHelp}>{busy === 'help' ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} 读取命令索引</button></div>
            </>
          ) : null}
        </section>

        <section className="card p4-card toolbox-output-card">
          <div className="obs-card-head"><h3><Terminal size={15} /> 输出 {outputKind ? <span className="mono">· {outputKind}</span> : null}</h3>
            {output ? <div className="obs-export"><button type="button" className="btn btn-sm" onClick={() => copy(output)}>{copied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {copied ? '已复制' : '复制'}</button></div> : null}</div>
          {tab === 'history' ? (
            history.length > 0 ? <ol className="toolbox-history">{history.map((h, i) => <li key={i} className="mono">{h}</li>)}</ol> : <div className="obs-note">点击“读取命令历史”后在此列出 history 事件。</div>
          ) : null}
          {tab === 'help' ? (
            filteredHelp.length > 0 ? (
              <div className="classes-table-wrap"><table className="classes-table"><thead><tr><th>命令</th><th>摘要</th></tr></thead><tbody>{filteredHelp.map((h) => <tr key={h.name}><td className="mono config-key">{h.name}</td><td className="muted">{h.summary}</td></tr>)}</tbody></table></div>
            ) : <div className="obs-note">还没有 help 索引。点击“读取命令索引”执行 help。</div>
          ) : null}
          {tab !== 'history' && tab !== 'help' ? (
            output ? <pre className="obs-pre toolbox-pre">{output}</pre> : <div className="obs-note">执行后在此显示返回文本 / 结构化结果。</div>
          ) : null}
          {elapsed != null ? <div className="obs-note mono">最近一次耗时 {formatMsNumber(elapsed)}</div> : null}
        </section>
      </div>
    </div>
  );
}

export { execErrorMessage };
