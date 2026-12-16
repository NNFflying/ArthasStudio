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
import { arthasExec, errorMessage, type ArthasEvent } from '../lib/arthas';
import { useConnection } from './ConnectionContext';

const MAX_SAMPLES = 180;

export interface MemoryPool {
  name: string;
  used: number;
  total: number;
  max: number | null;
}

export interface GcStat {
  name: string;
  count: number;
  time: number;
}

export interface RuntimeInfo {
  javaHome: string | null;
  javaVersion: string | null;
  osName: string | null;
  osVersion: string | null;
  processors: number | null;
  systemLoadAverage: number | null;
  timestamp: number | null;
  uptime: number | null;
}

export interface DashboardThread {
  id: number | null;
  name: string;
  state: string;
  cpu: number;
  deltaTime: number;
  time: number;
  daemon: boolean;
  group: string | null;
}

export interface DashboardSample {
  id: number;
  receivedAt: number;
  heapUsed: number;
  heapCommitted: number;
  heapMax: number | null;
  nonheapUsed: number;
  nonheapCommitted: number;
  nonheapMax: number | null;
  heapPools: MemoryPool[];
  nonheapPools: MemoryPool[];
  gc: GcStat[];
  runtime: RuntimeInfo;
  threads: DashboardThread[];
  threadStates: Record<string, number>;
  threadCount: number;
  runnableCount: number;
  daemonCount: number;
  gcCountTotal: number;
  gcTimeTotal: number;
}

interface LiveContextValue {
  samples: DashboardSample[];
  latest: DashboardSample | null;
  paused: boolean;
  setPaused: (value: boolean | ((prev: boolean) => boolean)) => void;
  intervalMs: number;
  setIntervalMs: (value: number) => void;
  refreshNow: () => void;
  lastError: string | null;
  lastUpdatedAt: number | null;
  fetchCount: number;
  loading: boolean;
  sampling: boolean;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toPool(raw: unknown): MemoryPool | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name);
  if (!name) return null;
  const maxRaw = num(r.max);
  return {
    name,
    used: num(r.used) ?? 0,
    total: num(r.total) ?? 0,
    max: maxRaw != null && maxRaw > 0 ? maxRaw : null
  };
}

function toThread(raw: unknown): DashboardThread | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    id: num(r.id),
    name: str(r.name) || '(unnamed)',
    state: str(r.state) || 'UNKNOWN',
    cpu: num(r.cpu) ?? 0,
    deltaTime: num(r.deltaTime) ?? 0,
    time: num(r.time) ?? 0,
    daemon: Boolean(r.daemon),
    group: str(r.group)
  };
}

export function parseDashboardEvent(
  event: ArthasEvent,
  receivedAt: number,
  id: number
): DashboardSample | null {
  if (!event || event.type !== 'dashboard') return null;
  const memoryInfo = event.memoryInfo as Record<string, unknown> | undefined;
  if (!memoryInfo) return null;
  const heapRaw = Array.isArray(memoryInfo.heap) ? memoryInfo.heap : [];
  const nonheapRaw = Array.isArray(memoryInfo.nonheap) ? memoryInfo.nonheap : [];
  const heapAll = heapRaw.map(toPool).filter((p): p is MemoryPool => Boolean(p));
  const nonheapAll = nonheapRaw.map(toPool).filter((p): p is MemoryPool => Boolean(p));
  const heapSummary = heapAll.find((p) => p.name === 'heap') ?? heapAll[0] ?? null;
  const nonheapSummary = nonheapAll.find((p) => p.name === 'nonheap') ?? nonheapAll[0] ?? null;
  const heapPools = heapAll.filter((p) => p !== heapSummary && p.name !== 'heap');
  const nonheapPools = nonheapAll.filter((p) => p !== nonheapSummary && p.name !== 'nonheap');

  const gcRaw = Array.isArray(event.gcInfos) ? (event.gcInfos as unknown[]) : [];
  const gc: GcStat[] = gcRaw
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      const name = str(r.name);
      if (!name) return null;
      return {
        name,
        count: num(r.collectionCount) ?? 0,
        time: num(r.collectionTime) ?? 0
      };
    })
    .filter((g): g is GcStat => Boolean(g));

  const runtimeRaw = (event.runtimeInfo ?? {}) as Record<string, unknown>;
  const runtime: RuntimeInfo = {
    javaHome: str(runtimeRaw.javaHome),
    javaVersion: str(runtimeRaw.javaVersion),
    osName: str(runtimeRaw.osName),
    osVersion: str(runtimeRaw.osVersion),
    processors: num(runtimeRaw.processors),
    systemLoadAverage: num(runtimeRaw.systemLoadAverage),
    timestamp: num(runtimeRaw.timestamp),
    uptime: num(runtimeRaw.uptime)
  };

  const threadsRaw = Array.isArray(event.threads) ? event.threads : [];
  const threads = threadsRaw.map(toThread).filter((t): t is DashboardThread => Boolean(t));
  const threadStates: Record<string, number> = {};
  for (const t of threads) {
    threadStates[t.state] = (threadStates[t.state] ?? 0) + 1;
  }

  const heapUsed = heapSummary ? heapSummary.used : heapPools.reduce((sum, p) => sum + p.used, 0);
  const heapCommitted = heapSummary ? heapSummary.total : heapPools.reduce((sum, p) => sum + p.total, 0);
  const heapMax = heapSummary ? heapSummary.max : null;
  const nonheapUsed = nonheapSummary ? nonheapSummary.used : nonheapPools.reduce((sum, p) => sum + p.used, 0);
  const nonheapCommitted = nonheapSummary ? nonheapSummary.total : nonheapPools.reduce((sum, p) => sum + p.total, 0);
  const nonheapMax = nonheapSummary ? nonheapSummary.max : null;

  return {
    id,
    receivedAt,
    heapUsed,
    heapCommitted,
    heapMax,
    nonheapUsed,
    nonheapCommitted,
    nonheapMax,
    heapPools,
    nonheapPools,
    gc,
    runtime,
    threads,
    threadStates,
    threadCount: threads.length,
    runnableCount: threadStates.RUNNABLE ?? 0,
    daemonCount: threads.filter((t) => t.daemon).length,
    gcCountTotal: gc.reduce((sum, g) => sum + g.count, 0),
    gcTimeTotal: gc.reduce((sum, g) => sum + g.time, 0)
  };
}

const LiveContext = createContext<LiveContextValue | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const { connection, revalidate } = useConnection();
  const [samples, setSamples] = useState<DashboardSample[]>([]);
  const [paused, setPaused] = useState(false);
  const [intervalMs, setIntervalMsState] = useState(1000);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [fetchCount, setFetchCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const sampleIdRef = useRef(0);
  const generationRef = useRef(0);
  const errorStreakRef = useRef(0);

  const connected = connection.status === 'connected';
  const baseUrl = connection.baseUrl;

  useEffect(() => {
    if (connection.status !== 'connected') {
      setSamples([]);
      setLastError(null);
      setLastUpdatedAt(null);
      setFetchCount(0);
      setLoading(false);
      errorStreakRef.current = 0;
    }
  }, [connection.status, connection.baseUrl]);

  useEffect(() => {
    if (!connected || paused) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    const generation = ++generationRef.current;
    const isCurrent = () => !cancelled && generationRef.current === generation;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    const loop = async () => {
      while (isCurrent()) {
        const started = Date.now();
        setLoading(true);
        try {
          const outcome = await arthasExec(baseUrl, 'dashboard -n 1 -i 500', 6000);
          if (!isCurrent()) return;
          const event = outcome.results.find((r) => r.type === 'dashboard');
          if (event) {
            const sample = parseDashboardEvent(event, Date.now(), ++sampleIdRef.current);
            if (sample) {
              setSamples((prev) => [...prev.slice(-(MAX_SAMPLES - 1)), sample]);
              setLastUpdatedAt(sample.receivedAt);
              setLastError(null);
              setFetchCount((count) => count + 1);
              errorStreakRef.current = 0;
            } else {
              setLastError('dashboard 事件缺少 memoryInfo');
            }
          } else {
            const statusEvent = outcome.results.find((r) => r.type === 'status');
            const messageEvent = outcome.results.find((r) => r.type === 'message');
            const detail =
              (statusEvent && typeof statusEvent.message === 'string' && statusEvent.message) ||
              (messageEvent && typeof messageEvent.message === 'string' && messageEvent.message) ||
              'dashboard 未返回 dashboard 事件';
            setLastError(detail);
            errorStreakRef.current += 1;
          }
        } catch (err) {
          if (!isCurrent()) return;
          setLastError(errorMessage(err));
          errorStreakRef.current += 1;
          if (errorStreakRef.current >= 3) {
            errorStreakRef.current = 0;
            void revalidate();
          }
        } finally {
          if (isCurrent()) setLoading(false);
        }
        if (!isCurrent()) return;
        const elapsed = Date.now() - started;
        await sleep(Math.max(200, intervalMs - elapsed));
      }
    };

    void loop();
    return () => {
      cancelled = true;
      generationRef.current++;
    };
  }, [connected, baseUrl, paused, intervalMs, refreshNonce, revalidate]);

  const refreshNow = useCallback(() => setRefreshNonce((n) => n + 1), []);
  const setIntervalMs = useCallback((value: number) => {
    if (Number.isFinite(value) && value >= 500) setIntervalMsState(value);
  }, []);

  const latest = samples.length > 0 ? samples[samples.length - 1] : null;

  const value = useMemo<LiveContextValue>(
    () => ({
      samples,
      latest,
      paused,
      setPaused,
      intervalMs,
      setIntervalMs,
      refreshNow,
      lastError,
      lastUpdatedAt,
      fetchCount,
      loading,
      sampling: connected && !paused
    }),
    [samples, latest, paused, intervalMs, setIntervalMs, refreshNow, lastError, lastUpdatedAt, fetchCount, loading, connected]
  );

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveContextValue {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error('useLive must be used inside LiveProvider');
  return ctx;
}
