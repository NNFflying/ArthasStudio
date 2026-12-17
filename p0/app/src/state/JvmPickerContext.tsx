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
  attachJvm,
  errorMessage,
  isTauriRuntime,
  listJavaProcesses,
  type JavaProcess
} from '../lib/arthas';
import { useConnection } from './ConnectionContext';

interface JvmPickerContextValue {
  open: boolean;
  openPicker: () => void;
  closePicker: () => void;
  processes: JavaProcess[];
  javaHome: string | null;
  loading: boolean;
  listError: string | null;
  attachingPid: number | null;
  attachingName: string | null;
  attachError: string | null;
  refresh: () => Promise<void>;
  selectProcess: (proc: JavaProcess) => Promise<void>;
}

const JvmPickerContext = createContext<JvmPickerContextValue | null>(null);
const PROCESS_MONITOR_INTERVAL_MS = 3000;

function isLoopbackBaseUrl(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return hostname === 'localhost' || hostname === '::1' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return false;
  }
}

export function JvmPickerProvider({ children }: { children: ReactNode }) {
  const { connection, connect, disconnect, revalidate } = useConnection();
  const [open, setOpen] = useState(false);
  const [processes, setProcesses] = useState<JavaProcess[]>([]);
  const [javaHome, setJavaHome] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [attachingPid, setAttachingPid] = useState<number | null>(null);
  const [attachingName, setAttachingName] = useState<string | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const listSeqRef = useRef(0);
  const attachingRef = useRef<number | null>(null);
  const monitoredTargetRef = useRef<{ pid: number; baseUrl: string } | null>(null);
  const currentConnectionRef = useRef(connection);
  currentConnectionRef.current = connection;

  const refresh = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setLoading(true);
    setListError(null);
    try {
      const result = await listJavaProcesses();
      if (seq !== listSeqRef.current) return;
      setProcesses(Array.isArray(result.processes) ? result.processes : []);
      setJavaHome(result.javaHome ?? null);
    } catch (err) {
      if (seq !== listSeqRef.current) return;
      setProcesses([]);
      setJavaHome(null);
      setListError(errorMessage(err));
    } finally {
      if (seq === listSeqRef.current) setLoading(false);
    }
  }, []);

  const openPicker = useCallback(() => {
    setAttachError(null);
    setOpen(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (connection.status === 'connected') {
      const pid = connection.info?.pid;
      monitoredTargetRef.current =
        pid != null && isLoopbackBaseUrl(connection.baseUrl)
          ? { pid, baseUrl: connection.baseUrl }
          : null;
    } else if (connection.status === 'disconnected') {
      monitoredTargetRef.current = null;
    } else if (
      connection.status === 'error' &&
      monitoredTargetRef.current?.baseUrl !== connection.baseUrl
    ) {
      monitoredTargetRef.current = null;
    }

    if (!isTauriRuntime()) return;

    let stopped = false;
    let checking = false;
    let missingSamples = 0;
    let exitHandled = false;

    const checkProcess = async () => {
      if (stopped || checking || attachingRef.current != null) return;
      const target = monitoredTargetRef.current;
      const current = currentConnectionRef.current;
      if (
        !target ||
        target.baseUrl !== current.baseUrl ||
        (current.status !== 'connected' && current.status !== 'error') ||
        (current.info?.pid != null && current.info.pid !== target.pid)
      ) {
        missingSamples = 0;
        return;
      }

      checking = true;
      try {
        const result = await listJavaProcesses();
        if (stopped) return;
        const latestTarget = monitoredTargetRef.current;
        const latestConnection = currentConnectionRef.current;
        if (
          !latestTarget ||
          latestTarget.pid !== target.pid ||
          latestTarget.baseUrl !== target.baseUrl ||
          latestConnection.baseUrl !== target.baseUrl ||
          (latestConnection.status !== 'connected' && latestConnection.status !== 'error')
        ) {
          missingSamples = 0;
          return;
        }
        if (result.processes.some((proc) => proc.pid === target.pid)) {
          missingSamples = 0;
          return;
        }

        missingSamples += 1;
        if (missingSamples < 2 || exitHandled || attachingRef.current != null) return;
        exitHandled = true;
        disconnect();
        setAttachError('当前监控的 JVM 进程（PID ' + target.pid + '）已退出。请选择另一个正在运行的 Java 进程。');
        setOpen(true);
        void refresh();
      } catch {
        // A failed process enumeration is inconclusive; keep monitoring without disconnecting.
        missingSamples = 0;
      } finally {
        checking = false;
      }
    };

    const timer = window.setInterval(() => void checkProcess(), PROCESS_MONITOR_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [connection.status, connection.baseUrl, connection.info?.pid, disconnect, refresh]);

  const closePicker = useCallback(() => {
    if (attachingRef.current != null) return;
    setAttachError(null);
    setOpen(false);
  }, []);

  const selectProcess = useCallback(async (proc: JavaProcess) => {
    if (attachingRef.current != null) return;
    if (connection.status === 'connected' && connection.info?.pid === proc.pid) {
      setAttachError(null);
      setOpen(false);
      return;
    }
    attachingRef.current = proc.pid;
    setAttachingPid(proc.pid);
    setAttachingName(proc.name);
    setAttachError(null);
    try {
      const result = await attachJvm(proc.pid);
      const ok = await connect(result.baseUrl);
      if (!ok) {
        throw new Error(
          'Arthas 已附加到 PID ' + proc.pid + '（' + result.baseUrl + '），但 version/session 连接校验失败；请重试，或在连接设置中手动填写该地址。'
        );
      }
      setOpen(false);
    } catch (err) {
      setAttachError(errorMessage(err));
      if (connection.status === 'connected') {
        void revalidate();
      }
    } finally {
      attachingRef.current = null;
      setAttachingPid(null);
      setAttachingName(null);
    }
  }, [connect, connection.info, connection.status, revalidate]);

  const value = useMemo<JvmPickerContextValue>(
    () => ({
      open,
      openPicker,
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
    }),
    [open, openPicker, closePicker, processes, javaHome, loading, listError, attachingPid, attachingName, attachError, refresh, selectProcess]
  );

  return <JvmPickerContext.Provider value={value}>{children}</JvmPickerContext.Provider>;
}

export function useJvmPicker(): JvmPickerContextValue {
  const ctx = useContext(JvmPickerContext);
  if (!ctx) throw new Error('useJvmPicker must be used inside JvmPickerProvider');
  return ctx;
}
