import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Power, RefreshCw, X } from 'lucide-react';
import { baseUrlLabel, errorMessage, shutdownApp } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';

interface CloseAppDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function CloseAppDialog({ open, onClose }: CloseAppDialogProps) {
  const { connection } = useConnection();
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setClosing(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closing) onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, closing, onClose]);

  if (!open) return null;

  const connected = connection.status === 'connected';
  // Only a local Arthas instance is stopped on exit; remote instances (direct or
  // tunneled) stay untouched — closing only tears down the app-managed SSH tunnel.
  const stopLocalArthas = connected && connection.scope === 'local';
  const throughTunnel = connection.scope === 'ssh-tunnel';
  const isRemote = connection.scope !== 'local';
  const currentTarget = connected
    ? 'Arthas ' + (connection.info?.arthasVersion ?? '') +
      (connection.info?.pid != null ? ' · PID ' + connection.info.pid : '') +
      ' · ' + baseUrlLabel(connection.baseUrl)
    : '当前未连接 Arthas（仍会清理本应用托管的附加实例与 SSH 隧道）';

  const confirmClose = async () => {
    if (closing) return;
    setClosing(true);
    setError(null);
    try {
      await shutdownApp(stopLocalArthas ? connection.baseUrl : null);
    } catch (err) {
      setError(errorMessage(err));
      setClosing(false);
    }
  };

  return createPortal(
    <div
      className="overlay close-app-overlay"
      role="presentation"
      onMouseDown={() => {
        if (!closing) onClose();
      }}
    >
      <div
        className="card close-app-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="关闭程序"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="close-app-head">
          <div className="close-app-icon"><Power size={18} /></div>
          <div className="close-app-title">
            <h2>关闭 Arthas Studio？</h2>
            <p>
              {throughTunnel
                ? '将断开当前连接、清理 SSH 隧道并关闭软件。'
                : isRemote
                  ? '将断开远程连接并关闭软件（不会停止远程 Arthas 服务）。'
                  : '将断开 Arthas、停止 Arthas 服务并关闭软件。'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={closing} aria-label="取消关闭" title="取消">
            <X size={16} />
          </button>
        </div>

        <ul className="close-app-list">
          <li>
            <b>断开当前连接</b>
            <span className="mono">{currentTarget}</span>
          </li>
          <li>
            <b>
              {stopLocalArthas
                ? '停止 Arthas 服务'
                : isRemote
                  ? '保留远程 Arthas 服务'
                  : '清理本机附加实例与隧道'}
            </b>
            <span>
              {stopLocalArthas
                ? '向当前连接的 Arthas 发送 stop，并停止由本应用启动的附加进程'
                : throughTunnel
                  ? '不会向远程 Arthas 发送 stop；关闭时结束本应用建立的 SSH 隧道进程'
                  : isRemote
                    ? '不会向远程 Arthas 发送 stop；仅关闭本应用与远程服务器的连接'
                    : '清理由本应用启动的附加实例与 SSH 隧道（如有）'}
            </span>
          </li>
          <li>
            <b>关闭软件</b>
            <span>退出 Arthas Studio 窗口</span>
          </li>
        </ul>

        <div className="close-app-note">不会结束目标 Java 进程，也不会删除应用配置或数据。</div>

        {error ? (
          <div className="jvm-error" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="close-app-actions">
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={closing}>
            取消
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => void confirmClose()} disabled={closing}>
            {closing ? <RefreshCw size={13} className="spin" /> : <Power size={13} />}
            {closing ? '正在断开并关闭…' : '断开并关闭'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
