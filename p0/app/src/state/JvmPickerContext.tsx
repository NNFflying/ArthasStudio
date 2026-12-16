import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import {
  attachJvm,
  errorMessage,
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

export function JvmPickerProvider({ children }: { children: ReactNode }) {
  const { connection, connect, revalidate } = useConnection();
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
