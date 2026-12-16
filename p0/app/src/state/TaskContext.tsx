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
  asyncExec,
  closeSession,
  errorMessage,
  initSession,
  interruptJob,
  pullResults,
  type ArthasEvent
} from '../lib/arthas';
import { useConnection } from './ConnectionContext';

export type TaskKind = 'watch' | 'trace' | 'stack' | 'monitor' | 'tt' | 'line' | 'console' | 'dashboard' | string;
export type TaskStatus = 'starting' | 'running' | 'stopped' | 'completed' | 'error';

export interface ObsTask {
  id: number;
  kind: TaskKind;
  title: string;
  command: string;
  page: string;
  status: TaskStatus;
  startedAt: number;
  endedAt?: number;
  pid: number | null;
  baseUrl: string;
  sessionId: string | null;
  jobId: number | null;
  ttlSeconds: number | null;
  ttlDeadline?: number | null;
  events: ArthasEvent[];
  hitCount: number;
  errorText?: string;
  stopping?: boolean;
  rawCount: number;
  stoppingRequested?: boolean;
}

export interface StartTaskOptions {
  kind: TaskKind;
  title: string;
  command: string;
  page: string;
  ttlSeconds?: number | null;
  autoStopOnFirstStatus?: boolean;
  productPage?: boolean;
}

interface TaskContextValue {
  tasks: ObsTask[];
  activeTasks: ObsTask[];
  historyTasks: ObsTask[];
  startTask: (options: StartTaskOptions) => number;
  stopTask: (id: number) => Promise<void>;
  clearTask: (id: number) => void;
  clearStopped: () => void;
  tasksByKind: (kind: string) => ObsTask[];
}

const TaskContext = createContext<TaskContextValue | null>(null);
const MAX_EVENTS_PER_TASK = 2000;
const MAX_TASKS = 60;
const PULL_TIMEOUT_MS = 3500;
const STATUS_TYPES = new Set(['status', 'input_status', 'welcome', 'command', 'enhancer']);
const DEFAULT_TTL_SECONDS = 600;

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function normalizeTaskStatus(status: TaskStatus, stopping?: boolean): string {
  if (stopping && (status === 'starting' || status === 'running')) return '停止中';
  switch (status) {
    case 'starting': return '启动中';
    case 'running': return '监听中';
    case 'stopped': return '已停止';
    case 'completed': return '已完成';
    case 'error': return '异常';
    default: return status;
  }
}

export function isCountableEvent(kind: string, event: ArthasEvent): boolean {
  if (!event || typeof event.type !== 'string' || STATUS_TYPES.has(event.type)) return false;
  if (kind === 'dashboard') return event.type === 'dashboard';
  if (kind === 'watch') return event.type === 'watch';
  if (kind === 'trace') return event.type === 'trace';
  if (kind === 'stack') return event.type === 'stack';
  if (kind === 'monitor') return event.type === 'monitor';
  if (kind === 'tt') return event.type === 'tt';
  if (kind === 'line') return event.type === 'line';
  return event.type !== 'status';
}

export function TaskProvider({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const [tasks, setTasks] = useState<ObsTask[]>([]);
  const tasksRef = useRef<ObsTask[]>([]);
  const taskSeqRef = useRef(0);
  const abortMapRef = useRef<Map<number, { abort: boolean; stopping: boolean }>>(new Map());

  tasksRef.current = tasks;

  const patchTask = useCallback((id: number, updater: (task: ObsTask) => ObsTask) => {
    setTasks((prev) => prev.map((task) => (task.id === id ? updater(task) : task)));
  }, []);

  const isStopping = useCallback((id: number) => {
    return Boolean(abortMapRef.current.get(id)?.stopping);
  }, []);

  const stopTask = useCallback(async (id: number) => {
    const signal = abortMapRef.current.get(id);
    if (!signal || signal.stopping) return;
    signal.abort = true;
    signal.stopping = true;
    const task = tasksRef.current.find((item) => item.id === id);
    patchTask(id, (t) => ({ ...t, stopping: true }));
    if (task && task.sessionId) {
      try {
        await interruptJob(task.baseUrl, task.sessionId);
      } catch {
        // session may already be closed; the worker loop will finish cleanup
      }
    }
  }, [patchTask]);

  const clearTask = useCallback((id: number) => {
    const signal = abortMapRef.current.get(id);
    if (signal) {
      signal.abort = true;
      signal.stopping = true;
    }
    setTasks((prev) => prev.filter((task) => task.id !== id));
  }, []);

  const clearStopped = useCallback(() => {
    setTasks((prev) => prev.filter((task) => task.status === 'starting' || task.status === 'running' || task.status === 'stopped' ? task.status === 'starting' || task.status === 'running' : false));
  }, []);

  const runTask = useCallback(async (id: number, options: StartTaskOptions, baseUrl: string, pid: number | null) => {
    const signal = { abort: false, stopping: false };
    abortMapRef.current.set(id, signal);
    const ttlDeadline = options.ttlSeconds && options.ttlSeconds > 0 ? Date.now() + options.ttlSeconds * 1000 : null;
    let sessionId: string | null = null;
    let consumerId: string | null = null;
    let jobId: number | null = null;
    let finalStatus: TaskStatus = 'completed';
    let errorText: string | undefined;
    let rawCount = 0;

    try {
      const session = await initSession(baseUrl);
      sessionId = session.sessionId;
      consumerId = session.consumerId;
      patchTask(id, (task) => ({ ...task, sessionId }));

      if (!signal.abort) {
        const dispatched = await asyncExec(baseUrl, sessionId, options.command);
        jobId = dispatched.jobId;
        patchTask(id, (task) => ({ ...task, jobId, status: 'running' }));
      }

      let statusSeen = false;
      let statusCode = 0;
      while (!signal.abort) {
        if (ttlDeadline != null && Date.now() >= ttlDeadline) {
          finalStatus = 'stopped';
          errorText = '已达到自动停止时限（TTL ' + options.ttlSeconds + 's），正在停止任务。';
          break;
        }
        let pull;
        try {
          pull = await pullResults(baseUrl, sessionId, consumerId, PULL_TIMEOUT_MS);
        } catch (err) {
          if (signal.abort) break;
          const message = errorMessage(err);
          if (message.includes('超时')) continue;
          throw err;
        }
        rawCount += 1;
        if (signal.abort) break;
        const results = pull.results;
        if (results.length === 0) {
          await sleep(100);
          continue;
        }
        const contentEvents = results.filter((event) => event && typeof event.type === 'string' && event.type !== 'status' && (event.type !== 'message' || !(typeof event.message === 'string' && event.message.trim().toLowerCase().startsWith('welcome to arthas'))));
        if (contentEvents.length > 0) {
          patchTask(id, (task) => {
            const nextEvents = [...task.events, ...contentEvents];
            const trimmed = nextEvents.length > MAX_EVENTS_PER_TASK ? nextEvents.slice(nextEvents.length - MAX_EVENTS_PER_TASK) : nextEvents;
            const hitCount = trimmed.reduce((count, event) => count + (isCountableEvent(options.kind, event) ? 1 : 0), 0);
            return { ...task, events: trimmed, hitCount, rawCount };
          });
        }
        const statusEvent = results.find((event) => {
          if (event.type !== 'status') return false;
          if (jobId == null) return true;
          return event.jobId === jobId || event.jobId == null || event.jobId === 0;
        });
        if (statusEvent) {
          statusSeen = true;
          statusCode = typeof statusEvent.statusCode === 'number' ? statusEvent.statusCode : 0;
          if (statusCode !== 0) {
            finalStatus = 'error';
            errorText = typeof statusEvent.message === 'string' && statusEvent.message ? stripAnsi(statusEvent.message) : '命令返回状态码 ' + statusCode;
          } else {
            finalStatus = options.autoStopOnFirstStatus === false ? 'running' : 'completed';
          }
          if (finalStatus !== 'running') break;
        }
      }

      if (signal.abort) finalStatus = 'stopped';
      if (signal.abort && ttlDeadline != null && Date.now() >= ttlDeadline) finalStatus = 'stopped';
    } catch (err) {
      if (signal.abort) {
        finalStatus = 'stopped';
      } else {
        finalStatus = 'error';
        errorText = stripAnsi(errorMessage(err));
      }
    } finally {
      if (sessionId) {
        if (signal.abort) {
          try { await interruptJob(baseUrl, sessionId); } catch { /* ignore */ }
        }
        try { await closeSession(baseUrl, sessionId); } catch { /* ignore */ }
      }
      abortMapRef.current.delete(id);
      patchTask(id, (task) => ({
        ...task,
        status: finalStatus,
        endedAt: Date.now(),
        stopping: false,
        errorText: errorText ?? task.errorText,
        rawCount
      }));
    }
  }, [patchTask]);

  const startTask = useCallback((options: StartTaskOptions) => {
    const id = ++taskSeqRef.current;
    const now = Date.now();
    const ttlSeconds = options.ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : options.ttlSeconds;
    const baseUrl = connection.baseUrl;
    const pid = connection.info?.pid ?? null;
    const task: ObsTask = {
      id,
      kind: options.kind,
      title: options.title,
      command: options.command,
      page: options.page,
      status: 'starting',
      startedAt: now,
      pid,
      baseUrl,
      sessionId: null,
      jobId: null,
      ttlSeconds: ttlSeconds && ttlSeconds > 0 ? ttlSeconds : null,
      ttlDeadline: ttlSeconds && ttlSeconds > 0 ? now + ttlSeconds * 1000 : null,
      events: [],
      hitCount: 0,
      rawCount: 0
    };
    setTasks((prev) => {
      const next = [...prev, task];
      return next.length > MAX_TASKS ? next.slice(next.length - MAX_TASKS) : next;
    });
    if (connection.status !== 'connected') {
      patchTask(id, (t) => ({
        ...t,
        status: 'error',
        endedAt: Date.now(),
        errorText: '尚未连接 Arthas。请先连接目标 JVM 后再启动观测任务。'
      }));
      return id;
    }
    void runTask(id, options, baseUrl, pid);
    return id;
  }, [connection.baseUrl, connection.info, connection.status, patchTask, runTask]);

  useEffect(() => {
    if (connection.status !== 'connected') {
      abortMapRef.current.forEach((signal) => {
        if (!signal.stopping) signal.abort = true;
        signal.stopping = true;
      });
      setTasks((prev) => prev.map((task) => (
        task.status === 'starting' || task.status === 'running' || task.status === 'stopped'
          ? task.status === 'starting' || task.status === 'running'
            ? { ...task, status: 'stopped', stopping: true, errorText: task.errorText ?? '连接已断开，流式任务已停止。' }
            : task
          : task
      )));
    }
  }, [connection.status, connection.baseUrl]);

  const value = useMemo<TaskContextValue>(() => {
    const activeTasks = tasks.filter((task) => task.status === 'starting' || task.status === 'running' || task.status === 'stopped');
    const historyTasks = tasks.filter((task) => task.status === 'completed' || task.status === 'error');
    return {
      tasks,
      activeTasks,
      historyTasks,
      startTask,
      stopTask,
      clearTask,
      clearStopped,
      tasksByKind: (kind: string) => tasks.filter((task) => task.kind === kind)
    };
  }, [tasks, startTask, stopTask, clearTask, clearStopped]);

  return <TaskContext.Provider value={value}>{children}</TaskContext.Provider>;
}

export function useTasks(): TaskContextValue {
  const ctx = useContext(TaskContext);
  if (!ctx) throw new Error('useTasks must be used inside TaskProvider');
  return ctx;
}
