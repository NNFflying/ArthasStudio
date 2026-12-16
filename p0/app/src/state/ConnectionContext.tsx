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
  normalizeBaseUrl,
  testConnection,
  type ConnectionInfo
} from '../lib/arthas';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ConnectionState {
  status: ConnectionStatus;
  baseUrl: string;
  info: ConnectionInfo | null;
  error: string | null;
  lastCheckedAt: number | null;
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
  disconnect: () => void;
  revalidate: () => Promise<void>;
}

const BASE_URL_KEY = 'arthas-studio-base-url';

function loadSavedBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(BASE_URL_KEY);
    if (saved) return normalizeBaseUrl(saved);
  } catch {
    // localStorage can be unavailable in hardened webviews
  }
  return DEFAULT_BASE_URL;
}

function persistBaseUrl(baseUrl: string): void {
  try {
    window.localStorage.setItem(BASE_URL_KEY, baseUrl);
  } catch {
    // ignore storage failures
  }
}

const ConnectionContext = createContext<ConnectionContextValue | null>(null);

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const initialUrlRef = useRef<string>(loadSavedBaseUrl());
  const [connection, setConnection] = useState<ConnectionState>({
    status: 'disconnected',
    baseUrl: initialUrlRef.current,
    info: null,
    error: null,
    lastCheckedAt: null
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const baseUrlRef = useRef(connection.baseUrl);
  const seqRef = useRef(0);
  const autoTriedRef = useRef(false);

  baseUrlRef.current = connection.baseUrl;

  const connect = useCallback(async (rawUrl?: string, options?: ConnectOptions) => {
    const normalized = normalizeBaseUrl(rawUrl ?? baseUrlRef.current);
    const seq = ++seqRef.current;
    baseUrlRef.current = normalized;
    persistBaseUrl(normalized);
    setConnection((prev) => ({
      status: 'connecting',
      baseUrl: normalized,
      info: prev.baseUrl === normalized ? prev.info : null,
      error: null,
      lastCheckedAt: Date.now()
    }));
    try {
      const info = await testConnection(normalized);
      if (seq !== seqRef.current) return false;
      setConnection({
        status: 'connected',
        baseUrl: normalized,
        info,
        error: null,
        lastCheckedAt: Date.now()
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
        lastCheckedAt: Date.now()
      });
      return false;
    }
  }, []);

  const disconnect = useCallback(() => {
    seqRef.current++;
    setConnection((prev) => ({
      status: 'disconnected',
      baseUrl: prev.baseUrl,
      info: null,
      error: null,
      lastCheckedAt: Date.now()
    }));
  }, []);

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
              lastCheckedAt: Date.now()
            }
          : prev
      );
    }
  }, []);

  useEffect(() => {
    if (autoTriedRef.current) return;
    autoTriedRef.current = true;
    void connect(initialUrlRef.current, { silent: true });
  }, [connect]);

  const openDialog = useCallback(() => setDialogOpen(true), []);
  const closeDialog = useCallback(() => setDialogOpen(false), []);

  const value = useMemo<ConnectionContextValue>(
    () => ({ connection, dialogOpen, openDialog, closeDialog, connect, disconnect, revalidate }),
    [connection, dialogOpen, openDialog, closeDialog, connect, disconnect, revalidate]
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection(): ConnectionContextValue {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error('useConnection must be used inside ConnectionProvider');
  return ctx;
}
