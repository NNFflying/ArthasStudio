import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Plug, RefreshCw, Server, Terminal, WifiOff } from 'lucide-react';
import {
  baseUrlLabel,
  normalizeBaseUrl,
  splitUrlCredentials,
  withUrlCredentials,
  type SshTunnelConfig
} from '../lib/arthas';
import { loadSavedTunnelConfig, useConnection } from '../state/ConnectionContext';

type ConnMode = 'url' | 'ssh';

function parsePort(value: string, fallback: number): number {
  const parsed = Number(value.trim());
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
}

export default function ConnectionForm() {
  const { connection, connect, connectViaTunnel, disconnect } = useConnection();
  const initialCredentials = splitUrlCredentials(connection.baseUrl);
  const [draft, setDraft] = useState(initialCredentials.baseUrl);
  const [urlUser, setUrlUser] = useState(initialCredentials.username);
  const [urlPass, setUrlPass] = useState(initialCredentials.password);
  const [mode, setMode] = useState<ConnMode>(connection.scope === 'ssh-tunnel' ? 'ssh' : 'url');
  const [savedTunnel] = useState<SshTunnelConfig | null>(loadSavedTunnelConfig);
  const [sshHost, setSshHost] = useState(connection.tunnel?.host ?? savedTunnel?.host ?? '');
  const [sshPort, setSshPort] = useState(String(connection.tunnel?.sshPort ?? savedTunnel?.sshPort ?? 22));
  const [sshUser, setSshUser] = useState(connection.tunnel?.user ?? savedTunnel?.user ?? '');
  const [remotePort, setRemotePort] = useState(String(connection.tunnel?.remotePort ?? savedTunnel?.remotePort ?? 8563));
  const [keyPath, setKeyPath] = useState(savedTunnel?.keyPath ?? '');
  const inputId = 'arthas-base-url-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');

  useEffect(() => {
    const next = splitUrlCredentials(connection.baseUrl);
    setDraft(next.baseUrl);
    setUrlUser(next.username);
    setUrlPass(next.password);
  }, [connection.baseUrl]);

  useEffect(() => {
    setMode(connection.scope === 'ssh-tunnel' ? 'ssh' : 'url');
  }, [connection.scope]);

  useEffect(() => {
    const tunnel = connection.tunnel;
    if (!tunnel) return;
    setSshHost(tunnel.host);
    setSshPort(String(tunnel.sshPort));
    setSshUser(tunnel.user ?? '');
    setRemotePort(String(tunnel.remotePort));
  }, [connection.tunnel]);

  const connecting = connection.status === 'connecting';
  const connected = connection.status === 'connected';
  const normalizedDraft = normalizeBaseUrl(draft);
  const sshTunnelActive = connected && connection.scope === 'ssh-tunnel' && connection.tunnel != null;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (connecting) return;
    void connect(withUrlCredentials(draft, urlUser.trim(), urlPass));
  };

  const handleSshSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (connecting) return;
    void connectViaTunnel({
      host: sshHost.trim(),
      sshPort: parsePort(sshPort, 22),
      user: sshUser.trim() || undefined,
      remotePort: parsePort(remotePort, 8563),
      keyPath: keyPath.trim() || undefined
    });
  };

  return (
    <div className="conn-form">
      <div className="conn-mode-tabs" role="tablist" aria-label="连接方式">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'url'}
          className={'conn-mode-tab' + (mode === 'url' ? ' is-active' : '')}
          onClick={() => setMode('url')}
        >
          <Server size={13} />
          本机 / 远程直连
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'ssh'}
          className={'conn-mode-tab' + (mode === 'ssh' ? ' is-active' : '')}
          onClick={() => setMode('ssh')}
        >
          <Terminal size={13} />
          SSH 隧道（远程服务器）
        </button>
      </div>

      {mode === 'url' ? (
        <form className="conn-form" onSubmit={handleSubmit}>
          <label className="conn-label" htmlFor={inputId}>Arthas HTTP 地址</label>
          <div className="conn-input-row">
            <input
              id={inputId}
              className="conn-input mono"
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="http://127.0.0.1:8563"
              spellCheck={false}
              autoComplete="off"
              aria-label="Arthas HTTP 地址"
            />
            <button type="submit" className="btn btn-primary conn-submit" disabled={connecting}>
              {connecting ? <RefreshCw size={14} className="spin" /> : <Plug size={14} />}
              {connecting ? '连接中…' : connected ? '重新连接' : '连接 Arthas'}
            </button>
            {connected ? (
              <button type="button" className="btn" onClick={disconnect} title="断开当前 Arthas 连接">
                <WifiOff size={14} />
                断开
              </button>
            ) : null}
          </div>
          <div className="conn-grid conn-grid-half">
            <label className="conn-field">
              <span className="conn-label">用户名（可选，Basic 鉴权）</span>
              <input
                className="conn-input mono"
                type="text"
                value={urlUser}
                onChange={(event) => setUrlUser(event.target.value)}
                placeholder="对应 Arthas --username"
                spellCheck={false}
                autoComplete="off"
                aria-label="Arthas HTTP 用户名"
              />
            </label>
            <label className="conn-field">
              <span className="conn-label">密码（可选）</span>
              <input
                className="conn-input mono"
                type="password"
                value={urlPass}
                onChange={(event) => setUrlPass(event.target.value)}
                placeholder="对应 Arthas --password"
                autoComplete="off"
                aria-label="Arthas HTTP 密码"
              />
            </label>
          </div>
        </form>
      ) : (
        <form className="conn-form" onSubmit={handleSshSubmit}>
          <div className="conn-grid">
            <label className="conn-field">
              <span className="conn-label">SSH 服务器</span>
              <input
                className="conn-input mono"
                type="text"
                value={sshHost}
                onChange={(event) => setSshHost(event.target.value)}
                placeholder="例如 192.168.1.20 或 user@host"
                spellCheck={false}
                autoComplete="off"
                aria-label="SSH 服务器"
              />
            </label>
            <label className="conn-field">
              <span className="conn-label">SSH 端口</span>
              <input
                className="conn-input mono"
                type="text"
                inputMode="numeric"
                value={sshPort}
                onChange={(event) => setSshPort(event.target.value)}
                placeholder="22"
                spellCheck={false}
                autoComplete="off"
                aria-label="SSH 端口"
              />
            </label>
            <label className="conn-field">
              <span className="conn-label">用户名（可选）</span>
              <input
                className="conn-input mono"
                type="text"
                value={sshUser}
                onChange={(event) => setSshUser(event.target.value)}
                placeholder="例如 root"
                spellCheck={false}
                autoComplete="off"
                aria-label="SSH 用户名"
              />
            </label>
            <label className="conn-field">
              <span className="conn-label">远程 Arthas 端口</span>
              <input
                className="conn-input mono"
                type="text"
                inputMode="numeric"
                value={remotePort}
                onChange={(event) => setRemotePort(event.target.value)}
                placeholder="8563"
                spellCheck={false}
                autoComplete="off"
                aria-label="远程 Arthas HTTP 端口"
              />
            </label>
            <label className="conn-field conn-field-wide">
              <span className="conn-label">私钥文件（可选）</span>
              <input
                className="conn-input mono"
                type="text"
                value={keyPath}
                onChange={(event) => setKeyPath(event.target.value)}
                placeholder="留空则使用 ssh-agent 或 ~/.ssh/config"
                spellCheck={false}
                autoComplete="off"
                aria-label="SSH 私钥文件"
              />
            </label>
          </div>
          <div className="conn-input-row">
            <button type="submit" className="btn btn-primary conn-submit" disabled={connecting}>
              {connecting ? <RefreshCw size={14} className="spin" /> : <KeyRound size={14} />}
              {connecting ? '建立隧道中…' : sshTunnelActive ? '重新建立隧道' : '建立隧道并连接'}
            </button>
            {connected ? (
              <button type="button" className="btn" onClick={disconnect} title="断开当前 Arthas 连接">
                <WifiOff size={14} />
                断开
              </button>
            ) : null}
          </div>
        </form>
      )}

      {connected && connection.info ? (
        <div className="conn-status is-online" role="status">
          <CheckCircle2 size={15} />
          <div>
            <b>已连接 Arthas {connection.info.arthasVersion}</b>
            <span>
              {connection.scope === 'ssh-tunnel' && connection.tunnel
                ? (connection.tunnel.user ? connection.tunnel.user + '@' : '') +
                  connection.tunnel.host +
                  ' · SSH 隧道 → 127.0.0.1:' +
                  connection.tunnel.localPort +
                  '（远程 127.0.0.1:' +
                  connection.tunnel.remotePort +
                  '）' +
                  (connection.info.pid != null ? ' · PID ' + connection.info.pid : '')
                : baseUrlLabel(connection.baseUrl) +
                  (connection.info.pid != null ? ' · PID ' + connection.info.pid : '') +
                  (connection.scope === 'remote' ? ' · 远程 HTTP API 直连' : ' · HTTP API 直连')}
            </span>
          </div>
        </div>
      ) : null}

      {connecting ? (
        <div className="conn-status is-connecting" role="status">
          <RefreshCw size={15} className="spin" />
          <div>
            <b>
              {mode === 'ssh'
                ? '正在建立 SSH 隧道并连接 ' + (sshHost.trim() || '远程服务器') + '…'
                : '正在连接 ' + baseUrlLabel(normalizedDraft) + '…'}
            </b>
            <span>
              {mode === 'ssh'
                ? '通过系统 OpenSSH 客户端创建本地端口转发，再用 version / session 校验远程 Arthas'
                : '通过 version / session 命令校验 Arthas HTTP API'}
            </span>
          </div>
        </div>
      ) : null}

      {!connecting && !connected && connection.error ? (
        <div className="conn-status is-error" role="alert">
          <AlertTriangle size={15} />
          <div>
            <b>连接失败</b>
            <span>{connection.error}</span>
          </div>
        </div>
      ) : null}

      {!connecting && !connected && !connection.error ? (
        <div className="conn-status is-idle">
          <Server size={15} />
          <div>
            <b>尚未连接 Arthas</b>
            <span>
              {mode === 'ssh'
                ? '填写 SSH 服务器信息后点击「建立隧道并连接」；远程 Arthas 默认监听 127.0.0.1:8563'
                : '本机默认 http://127.0.0.1:8563；远程服务器填写 http://服务器IP:8563'}
            </span>
          </div>
        </div>
      ) : null}

      <p className="conn-hint">
        桌面端通过 Rust HTTP 客户端直连 <code>/api</code>，不受浏览器 CORS 限制；支持本机与远程服务器。远程直连如目标 Arthas
        使用 <code>--username</code> / <code>--password</code> 启动，请填写对应的用户名和密码（Basic 鉴权）。远程服务器推荐使用 SSH
        隧道（基于系统 OpenSSH 客户端，密钥或 ssh-agent 免密登录后自动转发）；直连远程 HTTP 为明文传输，请仅在可信网络使用。
      </p>
    </div>
  );
}
