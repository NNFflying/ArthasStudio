import { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { formatMs, outcomeBadgeClass, outcomeLabel, riskClass, verdictClass, verdictLabel } from '../lib/matrix';
import type { CommandInfo, HelpOption } from '../types';

interface CommandDrawerProps {
  command: CommandInfo | null;
  onClose: () => void;
  onNotify: (message: string) => void;
}

function optionLabel(option: HelpOption): string {
  const parts: string[] = [];
  if (option.shortName) parts.push('-' + option.shortName);
  if (option.longName) parts.push('--' + option.longName);
  return parts.join(', ') || 'option';
}

export default function CommandDrawer({ command, onClose, onNotify }: CommandDrawerProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [command?.name]);

  useEffect(() => {
    if (!command) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [command, onClose]);

  if (!command) return null;

  const primaryCommand =
    (command.primaryProbe && command.primaryProbe.command) ||
    (command.probes.find((p) => p.command)?.command) ||
    '';

  const copyPrimary = async () => {
    if (!primaryCommand) return;
    try {
      await navigator.clipboard.writeText(primaryCommand);
      setCopied(true);
      onNotify('已复制等效命令');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('复制失败，请手动选择命令文本');
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose} role="presentation">
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={'命令详情：' + command.name}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="drawer-head">
          <div>
            <div className="drawer-title-row">
              <h2>{command.name}</h2>
              <span className={riskClass(command.risk)}>{command.risk}</span>
              <span className={verdictClass(command.verdict)}><i />{verdictLabel(command.verdict)}</span>
            </div>
            <p>{command.zh} · {command.group} · {command.phase} · {command.listedInHelp ? 'help 已列出' : 'help 未列出（静态补齐）'}</p>
          </div>
          <button type="button" className="icon-btn bordered" onClick={onClose} aria-label="关闭详情">
            <X size={16} />
          </button>
        </header>

        <div className="drawer-body">
          <section className="drawer-section">
            <h3>P0 结论与证据</h3>
            {command.help && command.help.summary ? <p className="drawer-summary">{command.help.summary}</p> : null}
            {command.notes.length > 0 ? (
              <ul className="notes-list">
                {command.notes.map((note, i) => <li key={i}>{note}</li>)}
              </ul>
            ) : (
              <p className="help-note">该命令在 P0 探针中运行正常，返回类型为 {command.nativeEventTypes.join(', ') || 'status / message'}。</p>
            )}
          </section>

          {primaryCommand ? (
            <section className="drawer-section">
              <h3>等效命令 · 主探针</h3>
              <code className="probe-command">{primaryCommand}</code>
            </section>
          ) : null}

          <section className="drawer-section">
            <h3>探针记录 · {command.probes.length} 条</h3>
            <div className="probe-list">
              {command.probes.map((probe, i) => {
                const isFailure = probe.outcome === 'command-error' || probe.outcome === 'error' || probe.outcome === 'transport-error' || (probe.statusCode != null && probe.statusCode !== 0);
                const message = probe.statusMessage || (probe.error && probe.error.message) || '';
                return (
                  <div className="probe-row" key={probe.label + ':' + i}>
                    <div className="probe-row-top">
                      <span className="probe-label">{probe.label}</span>
                      <span className={outcomeBadgeClass(probe.outcome)}>{outcomeLabel(probe.outcome)}</span>
                      <span className="badge badge-neutral">{probe.transport === 'exec' ? 'exec' : probe.transport === 'async_session' ? 'async_session' : probe.transport}</span>
                      <span className="probe-meta">{formatMs(probe.elapsedMs)}</span>
                    </div>
                    {probe.command ? <code className="probe-command">{probe.command}</code> : null}
                    <div className="probe-detail">
                      {probe.contentTypes.length > 0 || probe.resultTypes.length > 0 ? (
                        <div className="type-chips">
                          {(probe.contentTypes.length > 0 ? probe.contentTypes : probe.resultTypes).map((t) => (
                            <span className="type-chip" key={t}>{t}</span>
                          ))}
                          <span className="muted">· {probe.contentEventCount} 个内容事件</span>
                        </div>
                      ) : null}
                      {probe.enhancer ? (
                        <div style={{ marginTop: 5 }}>
                          增强：<b>{probe.enhancer.success ? 'success' : 'failed'}</b>
                          {probe.enhancer.effect ? ' · ' + JSON.stringify(probe.enhancer.effect) : ''}
                        </div>
                      ) : null}
                      {probe.statusCode != null ? <div style={{ marginTop: 5 }}>statusCode：<b>{probe.statusCode}</b></div> : null}
                      {message ? <div className={isFailure ? 'probe-detail error' : 'probe-detail'} style={{ marginTop: 5 }}>{message}</div> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="drawer-section">
            <h3>Help 元数据</h3>
            {command.help ? (
              <>
                {command.help.usage ? <pre className="help-usage">{command.help.usage.trim()}</pre> : null}
                <p className="help-note">
                  {command.help.summary || '—'} · 来源：<code className="mono">help {command.name}</code>
                </p>
                {command.help.options.length > 0 ? (
                  <details className="help-details">
                    <summary>参数与选项（{command.help.arguments.length} 个位置参数 · {command.help.options.length} 个选项）</summary>
                    <ul className="help-options">
                      {command.help.options.slice(0, 60).map((opt) => (
                        <li key={opt.shortName || opt.longName || 'opt'}>
                          <code>{optionLabel(opt)}</code>
                          <span>{opt.description || '—'}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            ) : (
              <p className="help-note">
                该命令未出现在 <code className="mono">help</code> 返回的列表里，没有服务端参数 schema。
                {command.listedInHelp ? '' : ' 命令目录已静态补齐；P1 需决定客户端实现或 TTY 通道方案。'}
              </p>
            )}
          </section>

          <section className="drawer-section">
            <h3>原始夹具</h3>
            <code className="fixture-path">p0/{command.fixture}</code>
          </section>
        </div>

        <footer className="drawer-foot">
          <button type="button" className="btn btn-primary" onClick={copyPrimary} disabled={!primaryCommand}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? '已复制' : '复制等效命令'}
          </button>
          <button type="button" className="btn" onClick={onClose}>关闭</button>
        </footer>
      </aside>
    </div>
  );
}
