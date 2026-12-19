import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import {
  DEFAULT_BASE_URL,
  errorMessage,
  isLoopbackUrl,
  normalizeBaseUrl,
  startSshTunnel,
  stopSshTunnel,
  testConnection,
  type ConnectionInfo,
  type SshTunnelConfig,
  type SshTunnelInfo
} from '../lib/arthas';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
/** Where the connected Arthas runs: on this machine, on a remote server, or through an SSH tunnel. */
export type ConnectionScope = 'local' | 'remote' | 'ssh-tunnel';

export interface SshTunnelRef {
  id: string;
  host: string;
  user: string | null;
  sshPort: number;
  remotePort: number;
  localPort: number;
}

export interface ConnectionState {
  status: ConnectionStatus;
  baseUrl: string;
  info: ConnectionInfo | null;
  error: string | null;
  lastCheckedAt: number | null;
  scope: ConnectionScope;
  tunnel: SshTunnelRef | null;
}

interface ConnectOptions {
  silent?: boolean;
}

interface ConnectionContextValue {
  connection: ConnectionState;
  dialogOpen: boolean;
  openDialog: () => void;
  closeDialog: () => void;
  connect: (rawUrl?: string, options?: ConnectOptions) => Promise<boolean>;
  connectViaTunnel: (config: SshTunnelConfig, options?: ConnectOptions) => Promise<boolean>;
  disconnect: () => void;
  revalidate: () => Promise<void>;
}

const BASE_URL_KEY = 'arthas-studio-base-url';
const MODE_KEY = 'arthas-studio-connection-mode';
const TUNNEL_KEY = 'arthas-studio-ssh-tunnel';

type ConnectionMode = 'local' | 'remote' | 'ssh-tunnel';

function loadSavedBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(BASE_URL_KEY);
    if (saved) return normalizeBaseUrl(saved);
  } catch {
    // localStorage can be unavailable in hardened webviews
  }
  return DEFAULT_BASE_URL;
}

function loadSavedMode(): ConnectionMode {
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === 'local' || saved === 'remote' || saved === 'ssh-tunnel') return saved;
  } catch {
    // ignore storage failures
  }
  return 'local';
}

export function loadSavedTunnelConfig(): SshTunnelConfig | null {
  try {
    const raw = window.localStorage.getItem(TUNNEL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SshTunnelConfig>;
    if (!parsed || typeof parsed.host !== 'string' || !parsed.host.trim()) return null;
    return {
      host: parsed.host.trim(),
      sshPort: typeof parsed.sshPort === 'number' ? parsed.sshPort : undefined,
      user: typeof parsed.user === 'string' && parsed.user.trim() ? parsed.user.trim() : undefined,
      remotePort: typeof parsed.remotePort === 'number' ? parsed.remotePort : undefined,
      keyPath: typeof parsed.keyPath === 'string' && parsed.keyPath.trim() ? parsed.keyPath.trim() : undefined
    };
  } catch {
    return null;
  }
}

function loadSavedScope(): ConnectionScope {
  const mode = loadSavedMode();
  if (mode === 'ssh-tunnel') return 'ssh-tunnel';
  return isLoopbackUrl(loadSavedBaseUrl()) ? 'local' : 'remote';
}

function persistBaseUrl(baseUrl: string): void {
  try {
    window.localStorage.setItem(BASE_URL_KEY, baseUrl);
  } catch {
    // ignore storage failures
  }
}

function persistMode(mode: ConnectionMode): void {
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch {
    // ignore storage failures
  }
}

function persistTunnelConfig(config: SshTunnelConfig): void {
  try {
    window.localStorage.setItem(TUNNEL_KEY, JSON.stringify(config));
  } catch {
    // ignore storage failures
  }
}

const ConnectionContext = createContext<ConnectionContextValue | null>(null);

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const initialUrlRef = useRef<string>(loadSavedBaseUrl());
  const initialScopeRef = useRef<ConnectionScope>(loadSavedScope());
  const [connection, setConnection] = useState<ConnectionState>({
    status: 'disconnected',
    baseUrl: initialUrlRef.current,
    info: null,
    error: null,
    lastCheckedAt: null,
    scope: initialScopeRef.current,
    tunnel: null
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const baseUrlRef = useRef(connection.baseUrl);
  const tunnelIdRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const autoTriedRef = useRef(false);

  baseUrlRef.current = connection.baseUrl;

  const stopActiveTunnel = useCallback(async () => {
    const id = tunnelIdRef.current;
    tunnelIdRef.current = null;
    if (id) {
      await stopSshTunnel(id);
    }
  }, []);

  const connect = useCallback(async (rawUrl?: string, options?: ConnectOptions) => {
    const normalized = normalizeBaseUrl(rawUrl ?? baseUrlRef.current);
    const scope: ConnectionScope = isLoopbackUrl(normalized) ? 'local' : 'remote';
    const seq = ++seqRef.current;
    baseUrlRef.current = normalized;
    persistBaseUrl(normalized);
    persistMode(scope);
    await stopActiveTunnel();
    if (seq !== seqRef.current) return false;
    setConnection((prev) => ({
      status: 'connecting',
      baseUrl: normalized,
      info: prev.baseUrl === normalized ? prev.info : null,
      error: null,
      lastCheckedAt: Date.now(),
      scope,
      tunnel: null
    }));
    try {
      const info = await testConnection(normalized);
      if (seq !== seqRef.current) return false;
      setConnection({
        status: 'connected',
        baseUrl: normalized,
        info,
        error: null,
        lastCheckedAt: Date.now(),
        scope,
        tunnel: null
      });
      return true;
    } catch (err) {
      if (seq !== seqRef.current) return false;
      const message = errorMessage(err);
      setConnection({
        status: options?.silent ? 'disconnected' : 'error',
        baseUrl: normalized,
        info: null,
        error: message,
        lastCheckedAt: Date.now(),
        scope,
        tunnel: null
      });
      return false;
    }
  }, [stopActiveTunnel]);

  const connectViaTunnel = useCallback(async (config: SshTunnelConfig, options?: ConnectOptions) => {
    const seq = ++seqRef.current;
    const fallbackBaseUrl = baseUrlRef.current;
    await stopActiveTunnel();
    if (seq !== seqRef.current) return false;
    persistTunnelConfig(config);
    persistMode('ssh-tunnel');
    setConnection((prev) => ({
      status: 'connecting',
      baseUrl: prev.baseUrl,
      info: null,
      error: null,
      lastCheckedAt: Date.now(),
      scope: 'ssh-tunnel',
      tunnel: null
    }));

    let tunnelInfo: SshTunnelInfo;
    try {
      tunnelInfo = await startSshTunnel(config);
    } catch (err) {
      if (seq !== seqRef.current) return false;
      const message = errorMessage(err);
      setConnection({
        status: options?.silent ? 'disconnected' : 'error',
        baseUrl: fallbackBaseUrl,
        info: null,
        error: message,
        lastCheckedAt: Date.now(),
        scope: 'ssh-tunnel',
        tunnel: null
      });
      return false;
    }
    if (seq !== seqRef.current) {
      await stopSshTunnel(tunnelInfo.tunnelId);
      return false;
    }
    tunnelIdRef.current = tunnelInfo.tunnelId;
    baseUrlRef.current = tunnelInfo.baseUrl;
    const tunnelRef: SshTunnelRef = {
      id: tunnelInfo.tunnelId,
      host: tunnelInfo.sshHost,
      user: tunnelInfo.sshUser,
      sshPort: tunnelInfo.sshPort,
      remotePort: tunnelInfo.remotePort,
      localPort: tunnelInfo.localPort
    };
    try {
      const info = await testConnection(tunnelInfo.baseUrl);
      if (seq !== seqRef.current) {
        await stopSshTunnel(tunnelInfo.tunnelId);
        tunnelIdRef.current = null;
        baseUrlRef.current = fallbackBaseUrl;
        return false;
      }
      setConnection({
        status: 'connected',
        baseUrl: tunnelInfo.baseUrl,
        info,
        error: null,
        lastCheckedAt: Date.now(),
        scope: 'ssh-tunnel',
        tunnel: tunnelRef
      });
      return true;
    } catch (err) {
      await stopSshTunnel(tunnelInfo.tunnelId);
      tunnelIdRef.current = null;
      baseUrlRef.current = fallbackBaseUrl;
      if (seq !== seqRef.current) return false;
      const message = errorMessage(err);
      setConnection({
        status: options?.silent ? 'disconnected' : 'error',
        baseUrl: fallbackBaseUrl,
        info: null,
        error:
          'SSH 隧道已建立，但无法连接远程 Arthas：' +
          message +
          '（请确认远程 Arthas 的 HTTP 端口正确，且服务器 sshd 未禁用 TCP 转发 AllowTcpForwarding）',
        lastCheckedAt: Date.now(),
        scope: 'ssh-tunnel',
        tunnel: null
      });
      return false;
    }
  }, [stopActiveTunnel]);

  const disconnect = useCallback(() => {
    seqRef.current++;
    void stopActiveTunnel();
    setConnection((prev) => ({
      status: 'disconnected',
      baseUrl: prev.baseUrl,
      info: null,
      error: null,
      lastCheckedAt: Date.now(),
      scope: prev.scope,
      tunnel: null
    }));
  }, [stopActiveTunnel]);

  const revalidate = useCallback(async () => {
    const normalized = baseUrlRef.current;
    const seq = ++seqRef.current;
    try {
      const info = await testConnection(normalized);
      if (seq !== seqRef.current) return;
      setConnection((prev) =>
        prev.baseUrl === normalized
          ? { ...prev, status: 'connected', info, error: null, lastCheckedAt: Date.now() }
          : prev
      );
    } catch (err) {
      if (seq !== seqRef.current) return;
      setConnection((prev) =>
        prev.baseUrl === normalized
          ? {
              status: 'error',
              baseUrl: normalized,
              info: null,
              error: errorMessage(err),
              lastCheckedAt: Date.now(),
              scope: prev.scope,
              tunnel: prev.tunnel
            }
          : prev
      );
    }
  }, []);

  useEffect(() => {
    if (autoTriedRef.current) return;
    autoTriedRef.current = true;
    if (loadSavedMode() === 'ssh-tunnel') {
      const savedTunnel = loadSavedTunnelConfig();
      if (savedTunnel) {
        void connectViaTunnel(savedTunnel, { silent: true });
        return;
      }
    }
    void connect(initialUrlRef.current, { silent: true });
  }, [connect, connectViaTunnel]);

  const openDialog = useCallback(() => setDialogOpen(true), []);
  const closeDialog = useCallback(() => setDialogOpen(false), []);

  const value = useMemo<ConnectionContextValue>(
    () => ({ connection, dialogOpen, openDialog, closeDialog, connect, connectViaTunnel, disconnect, revalidate }),
    [connection, dialogOpen, openDialog, closeDialog, connect, connectViaTunnel, disconnect, revalidate]
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection(): ConnectionContextValue {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error('useConnection must be used inside ConnectionProvider');
  return ctx;
}
