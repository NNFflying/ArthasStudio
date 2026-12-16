import { Ban, Clock, RefreshCw, Square, Trash2 } from 'lucide-react';
import type { ObsTask } from '../state/TaskContext';
import { formatClock, formatDurationMs } from '../lib/format';

interface StreamToolbarProps {
  task: ObsTask | null;
  label: string;
  onStop?: (() => void) | null;
  onClear?: (() => void) | null;
  hint?: string;
}

export default function StreamToolbar({ task, label, onStop, onClear, hint }: StreamToolbarProps) {
  const running = Boolean(task && (task.status === 'starting' || task.status === 'running'));
  const stopping = Boolean(task?.stopping);
  const stopHandler = onStop ?? undefined;
  const clearHandler = onClear ?? undefined;
  const elapsed = task ? (task.endedAt ?? Date.now()) - task.startedAt : 0;
  return (
    <div className="card stream-toolbar">
      <div className="stream-tb-left">
        <span className={'stream-state' + (running && !stopping ? ' is-listening' : stopping ? ' is-stopping' : task ? ' is-ended' : ' is-idle')}>
          <i />
          {!task
            ? '未启动'
            : stopping
              ? '停止中'
              : task.status === 'starting'
                ? '启动中'
                : task.status === 'running'
                  ? '监听中'
                  : task.status === 'completed'
                    ? '已完成'
                    : task.status === 'error'
                      ? '异常'
                      : '已停止'}
        </span>
        <span className="stream-tb-meta">{label}</span>
        {task ? (
          <>
            <span className="stream-tb-chip mono">命中 <b>{task.hitCount}</b></span>
            <span className="stream-tb-chip mono"><Clock size={11} /> {formatDurationMs(elapsed)}</span>
            {task.jobId != null ? <span className="stream-tb-chip mono">job #{task.jobId}</span> : null}
            {task.ttlSeconds && running ? (
              <span className="stream-tb-chip mono" title="自动停止时限">
                TTL {Math.max(0, Math.ceil(((task.ttlDeadline ?? 0) - Date.now()) / 1000))}s
              </span>
            ) : null}
            {task.endedAt ? <span className="stream-tb-chip mono">结束 {formatClock(task.endedAt)}</span> : null}
          </>
        ) : null}
      </div>
      <div className="stream-tb-actions">
        {task && (task.status === 'stopped' || task.status === 'completed' || task.status === 'error' || (running && !stopping && onStop)) ? (
          running ? (
            <button type="button" className="btn btn-sm btn-danger-soft" onClick={stopHandler} disabled={stopping}>
              {stopping ? <RefreshCw size={13} className="spin" /> : <Square size={12} />}
              {stopping ? '停止中…' : '停止任务'}
            </button>
          ) : null
        ) : null}
        {running && !onStop ? (
          <span className="stream-tb-note"><Ban size={12} /> 请在任务中心停止</span>
        ) : null}
        {task && onClear && !running ? (
          <button type="button" className="btn btn-sm" onClick={clearHandler} title="解除当前任务并清空本页视图">
            <Trash2 size={12} />
            清空视图
          </button>
        ) : null}
      </div>
      {hint ? <div className="stream-tb-hint">{hint}</div> : null}
    </div>
  );
}
