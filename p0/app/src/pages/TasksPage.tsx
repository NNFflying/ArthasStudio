import { useMemo, useState } from 'react';
import { Activity, Cpu, Flame, History, ListTodo, RefreshCw, Square, Trash2, Waypoints, ScanLine, Gauge, Terminal } from 'lucide-react';
import { useConnection } from '../state/ConnectionContext';
import { isCountableEvent, normalizeTaskStatus, useTasks, type ObsTask } from '../state/TaskContext';
import { formatClock, formatDurationMs } from '../lib/format';
import type { PageId } from '../navigation';

interface TasksPageProps {
  onNavigate: (page: PageId) => void;
}

const KIND_META: Record<string, { label: string; icon: typeof Activity; page: PageId }> = {
  watch: { label: '方法观测', icon: Activity, page: 'watch' },
  trace: { label: '链路分析', icon: Waypoints, page: 'trace' },
  stack: { label: '链路分析', icon: Waypoints, page: 'trace' },
  tt: { label: '时空隧道', icon: History, page: 'tt' },
  line: { label: '源码行探针', icon: ScanLine, page: 'line' },
  dashboard: { label: '实时监控', icon: Gauge, page: 'live' },
  console: { label: 'Arthas 终端', icon: Terminal, page: 'console' },
  profiler: { label: '性能分析', icon: Flame, page: 'profiler' }
};

function kindMeta(kind: string) {
  return KIND_META[kind] ?? { label: kind, icon: Cpu, page: 'tasks' as PageId };
}

function TaskCard({ task, onStop, onClear, onOpen }: { task: ObsTask; onStop: () => void; onClear: () => void; onOpen: () => void }) {
  const meta = kindMeta(task.kind);
  const Icon = meta.icon;
  const running = task.status === 'starting' || task.status === 'running';
  const elapsed = (task.endedAt ?? Date.now()) - task.startedAt;
  return (
    <article className={'task-card is-' + task.status + (task.stopping ? ' is-stopping' : '')}>
      <div className="task-card-head">
        <span className="task-card-icon"><Icon size={15} /></span>
        <div className="task-card-title">
          <b>{task.title || task.command}</b>
          <span className="task-card-cmd mono">{task.command}</span>
        </div>
        <span className={'task-badge is-' + task.status}>{task.stopping ? '停止中' : normalizeTaskStatus(task.status)}</span>
      </div>
      <div className="task-card-meta">
        <span className="mono">#{task.id}</span>
        <span className="mono">命中 {task.hitCount}</span>
        <span className="mono"><RefreshCw size={10} /> {formatDurationMs(elapsed)}</span>
        {task.jobId != null ? <span className="mono">job #{task.jobId}</span> : null}
        {task.pid != null ? <span className="mono">PID {task.pid}</span> : null}
        <span className="mono">{formatClock(task.startedAt)}</span>
      </div>
      {task.errorText ? <div className="task-card-error">{task.errorText}</div> : null}
      {running && task.ttlSeconds ? (
        <div className="task-card-ttl mono">TTL {Math.max(0, Math.ceil(((task.ttlDeadline ?? 0) - Date.now()) / 1000))}s 后自动停止</div>
      ) : null}
      <div className="task-card-actions">
        <button type="button" className="btn btn-sm" onClick={onOpen}>查看结果</button>
        {running ? (
          <button type="button" className="btn btn-sm btn-danger-soft" onClick={onStop} disabled={task.stopping}>
            <Square size={11} /> {task.stopping ? '停止中…' : '停止'}
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={onClear} title="从列表移除该任务记录">
            <Trash2 size={11} /> 移除
          </button>
        )}
      </div>
    </article>
  );
}

export default function TasksPage({ onNavigate }: TasksPageProps) {
  const { connection } = useConnection();
  const { tasks, activeTasks, historyTasks, stopTask, clearTask, clearStopped } = useTasks();
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const connected = connection.status === 'connected';

  const shown = tab === 'active' ? activeTasks : historyTasks;
  const totals = useMemo(() => {
    const hits = tasks.reduce((sum, task) => sum + task.hitCount, 0);
    return { active: activeTasks.filter((t) => t.status === 'starting' || t.status === 'running').length, hits };
  }, [tasks, activeTasks]);

  const stopAll = () => {
    activeTasks.filter((t) => t.status === 'starting' || t.status === 'running').forEach((t) => void stopTask(t.id));
  };

  return (
    <div className="page tasks-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">TASK CENTER · 多会话任务编排（init_session → async_exec → pull_results）</div>
          <h1>任务中心 <span className="h1-sub">session pool · interrupt_job</span></h1>
          <p className="page-lead">每个观测任务绑定独立 Arthas 会话；离开页面任务不中断，可在此查看状态、命中数、耗时并统一停止。</p>
        </div>
        <div className="page-actions">
          <span className={'conn-pill ' + (connected ? 'is-online' : 'is-offline')}><span className="status-dot" />{connected ? '已连接 ' + (connection.info?.arthasVersion ?? '') : '未连接 Arthas'}</span>
        </div>
      </div>

      <div className="task-summary">
        <div className="task-summary-card"><span>运行中任务</span><b className="mono">{totals.active}</b><i>个独立会话</i></div>
        <div className="task-summary-card"><span>累计任务</span><b className="mono">{tasks.length}</b><i>本会话</i></div>
        <div className="task-summary-card"><span>累计命中</span><b className="mono">{totals.hits}</b><i>事件</i></div>
        <div className="task-summary-actions">
          <button type="button" className="btn btn-sm btn-danger-soft" onClick={stopAll} disabled={totals.active === 0}><Square size={11} /> 全部停止</button>
          <button type="button" className="btn btn-sm" onClick={clearStopped} disabled={historyTasks.length === 0}><Trash2 size={11} /> 清理历史</button>
        </div>
      </div>

      <div className="obs-seg task-tabs" role="tablist" aria-label="任务视图">
        <button type="button" role="tab" aria-selected={tab === 'active'} className={tab === 'active' ? 'is-active' : ''} onClick={() => setTab('active')}>活动与已停止 <span className="mono">{activeTasks.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-active' : ''} onClick={() => setTab('history')}>历史 <span className="mono">{historyTasks.length}</span></button>
      </div>

      {shown.length === 0 ? (
        <div className="card obs-empty">
          <div className="obs-empty-icon"><ListTodo size={22} /></div>
          <h3>{tab === 'active' ? '没有活动任务' : '还没有已结束的任务'}</h3>
          <p>在方法观测、链路分析、时空隧道或源码行探针页启动一个观测任务后，它会出现在这里并保持运行，直到完成、被停止或达到 TTL。</p>
          <div className="task-empty-actions">
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('watch')}>打开方法观测</button>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('console')}>打开终端</button>
          </div>
        </div>
      ) : (
        <div className="task-grid">
          {shown.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              onStop={() => void stopTask(task.id)}
              onClear={() => clearTask(task.id)}
              onOpen={() => onNavigate(kindMeta(task.kind).page)}
            />
          ))}
        </div>
      )}

      <div className="obs-note">
        停止任务会向对应会话发送 interrupt_job 并关闭会话（close_session），不影响其他任务；服务端 <code>jobs / kill / fg / bg</code> 在 HTTP API 下不可用，相关能力仍请在终端通过 TTY 使用。
      </div>
    </div>
  );
}
