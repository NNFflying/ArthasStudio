import { useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  Terminal,
  X
} from 'lucide-react';
import { baseUrlLabel } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';
import { useJvmPicker } from '../state/JvmPickerContext';

export default function JvmPickerDialog() {
  const { connection, openDialog } = useConnection();
  const {
    open,
    closePicker,
    processes,
    javaHome,
    loading,
    listError,
    attachingPid,
    attachingName,
    attachError,
    refresh,
    selectProcess
  } = useJvmPicker();

  const busy = attachingPid != null;

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) closePicker();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, busy, closePicker]);

  const currentPid = connection.status === 'connected' ? connection.info?.pid ?? null : null;
  const ordered = useMemo(() => {
    if (currentPid == null) return processes;
    return [...processes].sort(
      (a, b) => Number(b.pid === currentPid) - Number(a.pid === currentPid)
    );
  }, [processes, currentPid]);

  if (!open) return null;

  const handleManual = () => {
    if (busy) return;
    closePicker();
    openDialog();
  };

  return (
    <div
      className="overlay jvm-overlay"
      onMouseDown={() => {
        if (!busy) closePicker();
      }}
      role="presentation"
    >
      <div
        className="card jvm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择正在运行的 Java 进程"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="jvm-head">
          <div>
            <div className="eyebrow">STARTUP · JVM TARGET SELECTOR</div>
            <h2>
              <Cpu size={18} />
              选择正在运行的 Java 进程
            </h2>
            <p className="jvm-sub">
              选择目标进程后，桌面端会自动附加 Arthas、开启本地 HTTP 端口、建立连接并直接进入实时监控。进入工作台后也可以随时点击这里切换其他 Java 进程。
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={closePicker}
            disabled={busy}
            aria-label="关闭 JVM 选择器"
            title={busy ? '正在附加 Arthas，请稍候' : '关闭'}
          >
            <X size={17} />
          </button>
        </div>

        {connection.status === 'connected' && connection.info ? (
          <div className="jvm-current">
            <CheckCircle2 size={16} />
            <div>
              <b>
                当前已连接 · Arthas {connection.info.arthasVersion}
                {connection.info.pid != null ? ' · PID ' + connection.info.pid : ''}
              </b>
              <span className="mono">{baseUrlLabel(connection.baseUrl)}</span>
            </div>
            <button type="button" className="btn btn-sm" onClick={closePicker} disabled={busy}>
              继续当前监控
            </button>
          </div>
        ) : null}

        {busy ? (
          <div className="jvm-progress" role="status">
            <RefreshCw size={15} className="spin" />
            <div>
              <b>正在附加并连接 PID {attachingPid}{attachingName ? ' · ' + attachingName : ''}…</b>
              <span>启动 arthas-boot --attach-only，等待 HTTP API 就绪，并校验 version / session；首次附加通常需要数秒。</span>
            </div>
          </div>
        ) : null}

        {listError ? (
          <div className="jvm-error" role="alert">
            <AlertTriangle size={15} />
            <span>{listError}</span>
          </div>
        ) : null}

        {attachError ? (
          <div className="jvm-error" role="alert">
            <AlertTriangle size={15} />
            <span>{attachError}</span>
          </div>
        ) : null}

        <div className="jvm-toolbar">
          <div className="jvm-toolbar-left">
            <span className="jvm-count">
              {loading && processes.length === 0
                ? '正在扫描本机 Java 进程…'
                : '发现 ' + processes.length + ' 个 Java 进程'}
            </span>
            {javaHome ? (
              <span className="jvm-java-home mono" title={javaHome}>JDK · {javaHome}</span>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void refresh()}
            disabled={loading || busy}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            刷新列表
          </button>
        </div>

        <div className="jvm-list">
          {loading && processes.length === 0 ? (
            <>
              <div className="jvm-skeleton" />
              <div className="jvm-skeleton" />
              <div className="jvm-skeleton" />
            </>
          ) : null}

          {!loading && !listError && processes.length === 0 ? (
            <div className="jvm-empty">
              <div className="jvm-empty-icon"><Cpu size={20} /></div>
              <h3>没有发现运行中的 Java 进程</h3>
              <p>先启动你的 Java 应用，再点击「刷新列表」；也可以手动连接一个已经开启 HTTP API 的 Arthas 实例。</p>
              <button type="button" className="btn btn-sm" onClick={() => void refresh()} disabled={loading || busy}>
                <RefreshCw size={13} />
                重新扫描
              </button>
            </div>
          ) : null}

          {ordered.map((proc) => {
            const isCurrent = currentPid != null && proc.pid === currentPid;
            const isBusy = attachingPid === proc.pid;
            const kindLabel = proc.kind === 'jar' ? 'JAR' : proc.kind === 'class' ? 'Main' : 'JVM';
            const actionLabel = isBusy
              ? '附加中…'
              : busy
                ? '等待中…'
                : isCurrent
                  ? '继续监控'
                  : currentPid != null
                    ? '切换并监控'
                    : '监控此进程';
            const detail = proc.main
              ? proc.main + (proc.args ? ' · ' + proc.args : '')
              : proc.args || '无法读取主类信息（仍可尝试附加）';
            return (
              <div
                className={'jvm-row' + (isCurrent ? ' is-current' : '') + (isBusy ? ' is-busy' : '')}
                key={proc.pid}
              >
                <div className="jvm-row-icon"><Cpu size={16} /></div>
                <div className="jvm-row-main">
                  <div className="jvm-row-title">
                    <span className="jvm-name" title={proc.name}>{proc.name}</span>
                    <span className="jvm-pid mono">PID {proc.pid}</span>
                    <span className="jvm-kind">{kindLabel}</span>
                    {isCurrent ? <span className="jvm-current-tag">当前连接</span> : null}
                  </div>
                  <div className="jvm-detail mono" title={detail}>{detail}</div>
                </div>
                <button
                  type="button"
                  className={'btn btn-sm jvm-attach-btn' + (isCurrent ? '' : ' btn-primary')}
                  onClick={() => void selectProcess(proc)}
                  disabled={busy}
                  title={isCurrent ? '关闭选择器并继续监控当前进程' : '自动附加 Arthas 并切换到此进程'}
                >
                  {isBusy ? <RefreshCw size={13} className="spin" /> : isCurrent ? <CheckCircle2 size={13} /> : <Play size={13} />}
                  {actionLabel}
                </button>
              </div>
            );
          })}
        </div>

        <div className="jvm-footer">
          <span className="jvm-footer-note">
            列表来自本机 <code>jps -lm</code>，已过滤 Jps 与 arthas-boot 自身；切换目标时只会自动停止由本应用启动的旧附加实例，不会结束目标 Java 进程。
          </span>
          <div className="jvm-footer-actions">
            <button type="button" className="btn btn-sm" onClick={handleManual} disabled={busy}>
              <Terminal size={13} />
              手动连接已有 Arthas
            </button>
            <button type="button" className="btn btn-sm" onClick={closePicker} disabled={busy}>
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
