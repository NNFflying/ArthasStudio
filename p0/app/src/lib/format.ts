export function formatMiB(bytes: number | null | undefined, digits = 1): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  return (bytes / 1024 / 1024).toFixed(digits) + ' MiB';
}

export function formatMiBValue(bytes: number | null | undefined, digits = 1): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  return (bytes / 1024 / 1024).toFixed(digits);
}

export function formatCapacity(bytes: number | null | undefined, digits = 2): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(digits) + ' GiB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MiB';
}

export function formatPercent(part: number, whole: number, digits = 1): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return '—';
  return ((part / whole) * 100).toFixed(digits) + '%';
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return days + ' 天 ' + hours + ' 小时';
  if (hours > 0) return hours + ' 小时 ' + minutes + ' 分';
  if (minutes > 0) return minutes + ' 分 ' + secs + ' 秒';
  return secs + ' 秒';
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return Math.round(ms) + ' ms';
  if (ms < 60000) return (ms / 1000).toFixed(2) + ' s';
  return Math.floor(ms / 60000) + ' 分 ' + Math.round((ms % 60000) / 1000) + ' 秒';
}

export function formatNanos(ns: number | null | undefined): string {
  if (ns == null || !Number.isFinite(ns)) return '—';
  if (ns < 1000) return ns + ' ns';
  if (ns < 1000000) return (ns / 1000).toFixed(1) + ' µs';
  if (ns < 1000000000) return (ns / 1000000).toFixed(2) + ' ms';
  return (ns / 1000000000).toFixed(2) + ' s';
}

export function formatMsNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value < 1000) return value.toFixed(digits) + ' ms';
  return (value / 1000).toFixed(2) + ' s';
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value);
}

export function formatClock(timestamp: number | null | undefined, withSeconds = true): string {
  if (timestamp == null || !Number.isFinite(timestamp)) return '—';
  const d = new Date(timestamp);
  const base = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  return withSeconds ? base + ':' + pad2(d.getSeconds()) : base;
}

export function formatDateTime(timestamp: number | null | undefined): string {
  if (timestamp == null || !Number.isFinite(timestamp)) return '—';
  const d = new Date(timestamp);
  return (
    d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
    pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
  );
}

const GC_NAMES: Record<string, string> = {
  g1_young_generation: 'G1 Young Generation',
  g1_old_generation: 'G1 Old Generation',
  g1_concurrent_gc: 'G1 Concurrent GC',
  ps_scavenge: 'PS Scavenge',
  ps_mark_sweep: 'PS MarkSweep',
  copy: 'Copy',
  mark_sweep_compact: 'MarkSweepCompact',
  zgc_cycles: 'ZGC Cycles',
  zgc_pauses: 'ZGC Pauses',
  shenandoah_cycles: 'Shenandoah Cycles',
  shenandoah_pauses: 'Shenandoah Pauses'
};

export function formatGcName(name: string): string {
  if (GC_NAMES[name]) return GC_NAMES[name];
  return name
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const POOL_NAMES: Record<string, string> = {
  heap: 'Heap',
  nonheap: 'Non-Heap',
  g1_eden_space: 'G1 Eden Space',
  g1_old_gen: 'G1 Old Gen',
  g1_survivor_space: 'G1 Survivor Space',
  g1_humongous: 'G1 Humongous',
  metaspace: 'Metaspace',
  compressed_class_space: 'Compressed Class Space',
  "codeheap_'non-nmethods'": 'CodeHeap Non-NMethods',
  "codeheap_'profiled_nmethods'": 'CodeHeap Profiled NMethods',
  "codeheap_'non-profiled_nmethods'": 'CodeHeap Non-Profiled NMethods',
  eden_space: 'Eden Space',
  survivor_space: 'Survivor Space',
  tenured_gen: 'Tenured Gen'
};

export function formatPoolName(name: string): string {
  if (POOL_NAMES[name]) return POOL_NAMES[name];
  return name.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export interface ThreadStateMeta {
  label: string;
  cls: string;
}

const THREAD_STATES: Record<string, ThreadStateMeta> = {
  RUNNABLE: { label: '运行中', cls: 'state-runnable' },
  WAITING: { label: '等待', cls: 'state-waiting' },
  TIMED_WAITING: { label: '限时等待', cls: 'state-timed-waiting' },
  BLOCKED: { label: '阻塞', cls: 'state-blocked' },
  NEW: { label: '新建', cls: 'state-new' },
  TERMINATED: { label: '已终止', cls: 'state-terminated' }
};

export function threadStateMeta(state: string | undefined): ThreadStateMeta {
  if (state && THREAD_STATES[state]) return THREAD_STATES[state];
  return { label: state || '未知', cls: 'state-terminated' };
}

export function truncateMiddle(text: string, max = 46): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return text.slice(0, head) + '…' + text.slice(-tail);
}
