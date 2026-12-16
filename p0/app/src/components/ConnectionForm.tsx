import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Plug, RefreshCw, Server, WifiOff } from 'lucide-react';
import { baseUrlLabel, normalizeBaseUrl } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';

export default function ConnectionForm() {
  const { connection, connect, disconnect } = useConnection();
  const [draft, setDraft] = useState(connection.baseUrl);
  const inputId = 'arthas-base-url-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');

  useEffect(() => {
    setDraft(connection.baseUrl);
  }, [connection.baseUrl]);

  const connecting = connection.status === 'connecting';
  const connected = connection.status === 'connected';
  const normalizedDraft = normalizeBaseUrl(draft);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (connecting) return;
    void connect(draft);
  };

  return (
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

      {connected && connection.info ? (
        <div className="conn-status is-online" role="status">
          <CheckCircle2 size={15} />
          <div>
            <b>已连接 Arthas {connection.info.arthasVersion}</b>
            <span>
              {baseUrlLabel(connection.baseUrl)}
              {connection.info.pid != null ? ' · PID ' + connection.info.pid : ''}
              {' · HTTP API 直连'}
            </span>
          </div>
        </div>
      ) : null}

      {connecting ? (
        <div className="conn-status is-connecting" role="status">
          <RefreshCw size={15} className="spin" />
          <div>
            <b>正在连接 {baseUrlLabel(normalizedDraft)}…</b>
            <span>通过 version / session 命令校验 Arthas HTTP API</span>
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
            <span>默认地址 http://127.0.0.1:8563，输入地址后点击「连接 Arthas」</span>
          </div>
        </div>
      ) : null}

      <p className="conn-hint">
        桌面端通过 Rust HTTP 客户端直连 <code>/api</code>，不受浏览器 CORS 限制；当前阶段仅支持本机 HTTP。
      </p>
    </form>
  );
}
