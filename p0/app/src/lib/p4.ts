import type { ArthasEvent } from './arthas';
import { numValue, strValue } from './observation';

// ---------- JFR ----------

export interface JfrForm {
  action: 'start' | 'dump' | 'stop';
  name: string;
  duration: string;
  filename: string;
  delay: string;
  settings: string;
  maxage: string;
  maxsize: string;
  dumpOnExit: boolean;
  recordingId: string;
}

export function defaultJfrForm(): JfrForm {
  return {
    action: 'start',
    name: 'arthas-rec',
    duration: '60s',
    filename: 'arthas-output/arthas-rec.jfr',
    delay: '',
    settings: '',
    maxage: '',
    maxsize: '',
    dumpOnExit: false,
    recordingId: ''
  };
}

export function buildJfrCommand(form: JfrForm): string {
  if (form.action === 'start') {
    const parts = ['jfr', 'start'];
    if (form.name.trim()) parts.push('-n', form.name.trim());
    if (form.duration.trim()) parts.push('--duration', form.duration.trim());
    if (form.filename.trim()) parts.push('-f', form.filename.trim());
    if (form.delay.trim()) parts.push('-d', form.delay.trim());
    if (form.settings.trim()) parts.push('-s', form.settings.trim());
    if (form.maxage.trim()) parts.push('--maxage', form.maxage.trim());
    if (form.maxsize.trim()) parts.push('--maxsize', form.maxsize.trim());
    if (form.dumpOnExit) parts.push('--dumponexit true');
    return parts.join(' ');
  }
  if (form.action === 'dump') {
    const parts = ['jfr', 'dump'];
    if (form.recordingId.trim()) parts.push('-r', form.recordingId.trim());
    if (form.filename.trim()) parts.push('-f', form.filename.trim());
    return parts.join(' ');
  }
  const parts = ['jfr', 'stop'];
  if (form.recordingId.trim()) parts.push('-r', form.recordingId.trim());
  return parts.join(' ');
}

export interface JfrRecording {
  id: number | null;
  name: string;
  duration: string;
  state: string;
}

export interface JfrOutput {
  output: string;
  startedId: number | null;
  stoppedId: number | null;
  recordings: JfrRecording[];
  outputFile: string | null;
  raw: string;
}

/** Parse jfr command output text: Started recording 2. / Recording: recording=1 name=x duration=PT20S (running) / Stop recording 2, The result will be written to: ... */
export function parseJfrOutput(text: string): JfrOutput {
  const started = text.match(/Started recording\s+(\d+)/i);
  const stopped = text.match(/(?:Stop recording|Dump recording)\s+(\d+)/i);
  const recordings: JfrRecording[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const recStart = line.match(/recording=(\d+)/);
    if (!recStart) continue;
    const rest = line.slice(recStart.index || 0);
    const durMatch = rest.match(/duration=([^\s(]+)/);
    const stateMatch = rest.match(/\(([^)]+)\)/);
    let afterName = rest.replace(/duration=[^\s(]+/, '').replace(/\([^)]*\)/, '').trim();
    const nameMatch = afterName.match(/name=(.*?)\s*$/);
    let name = nameMatch ? nameMatch[1].trim() : '';
    if (!name) {
      const idx = rest.indexOf('name=');
      if (idx >= 0) name = rest.slice(idx + 5).split('duration=')[0].replace(/\([^)]*\)/, '').trim();
    }
    recordings.push({ id: Number(recStart[1]), name: name || 'recording-' + recStart[1], duration: durMatch ? durMatch[1] : '', state: stateMatch ? stateMatch[1] : '' });
  }
  const fileMatch = text.match(/written to:\s*\n?\s*(.+)$/im);
  return {
    output: text,
    startedId: started ? Number(started[1]) : null,
    stoppedId: stopped ? Number(stopped[1]) : null,
    recordings,
    outputFile: fileMatch ? fileMatch[1].trim() : null,
    raw: text
  };
}

export function readJfrEvents(events: ArthasEvent[]): JfrOutput {
  const text = events.filter((e) => e.type === 'jfr' && typeof e.jfrOutput === 'string').map((e) => e.jfrOutput as string).join('\n');
  return parseJfrOutput(text);
}

// ---------- Profiler ----------

export type ProfilerFormat = 'flamegraph' | 'html' | 'flat' | 'traces' | 'collapsed' | 'tree' | 'jfr' | 'md';

export interface ProfilerForm {
  event: string;
  interval: string;
  duration: string;
  format: ProfilerFormat;
  file: string;
  threads: boolean;
  allUser: boolean;
  norm: boolean;
  simple: boolean;
  total: boolean;
  include: string;
  exclude: string;
  title: string;
}

export function defaultProfilerForm(): ProfilerForm {
  return {
    event: 'cpu',
    interval: '',
    duration: '30',
    format: 'html',
    file: 'arthas-output/profiler.html',
    threads: true,
    allUser: false,
    norm: false,
    simple: false,
    total: false,
    include: '',
    exclude: '',
    title: ''
  };
}

export function buildProfilerStartCommand(form: ProfilerForm): string {
  const parts = ['profiler', 'start'];
  if (form.event.trim()) parts.push('-e', form.event.trim());
  if (form.interval.trim()) parts.push('-i', form.interval.trim());
  if (form.duration.trim()) parts.push('-d', form.duration.trim());
  if (form.threads) parts.push('-t');
  if (form.allUser) parts.push('--all-user');
  if (form.norm) parts.push('--norm');
  if (form.simple) parts.push('-s');
  if (form.total) parts.push('--total');
  if (form.include.trim()) parts.push('-I', quoteSingle(form.include.trim()));
  if (form.exclude.trim()) parts.push('-X', quoteSingle(form.exclude.trim()));
  if (form.title.trim()) parts.push('--title', quoteSingle(form.title.trim()));
  return parts.join(' ');
}

export function quoteSingle(value: string): string {
  return "'" + value.replace(/'/g, '') + "'";
}

export function buildProfilerStopCommand(form: ProfilerForm): string {
  const parts = ['profiler', 'stop'];
  if (form.format) parts.push('-o', form.format);
  if (form.file.trim()) parts.push('-f', form.file.trim());
  return parts.join(' ');
}

export function buildProfilerStatusCommand(): string {
  return 'profiler status';
}

/** Extract meaningful failure message from exec results (handles profiler's status-only errors). */
export function execFailureMessage(events: ArthasEvent[], fallback = '命令执行失败'): string {
  const status = events.find((e) => e.type === 'status');
  const code = status && typeof status.statusCode === 'number' ? status.statusCode : 0;
  if (code === 0) return '';
  let message = '';
  if (status && typeof status.message === 'string' && status.message) message = status.message;
  if (!message) {
    const msgEv = events.find((e) => e.type === 'message' && typeof e.message === 'string' && !(e.message as string).toLowerCase().startsWith('welcome'));
    if (msgEv && typeof msgEv.message === 'string') message = msgEv.message;
  }
  const clean = (message || fallback).replace(/\u001b\[[0-9;]*m/g, '');
  return clean || fallback;
}

// ---------- collapsed / flame graph / md parsing ----------

export interface FlameNode {
  name: string;
  self: number;
  total: number;
  children: FlameNode[];
}

export interface CollapsedFrame {
  stack: string[];
  samples: number;
}

export function parseCollapsed(text: string): CollapsedFrame[] {
  const frames: CollapsedFrame[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.lastIndexOf(' ');
    if (idx <= 0) continue;
    const samples = numValue(trimmed.slice(idx + 1));
    if (samples == null) continue;
    const stack = trimmed.slice(0, idx).trim().split(';').filter(Boolean);
    if (stack.length > 0) frames.push({ stack, samples });
  }
  return frames;
}

export function buildFlameTree(frames: CollapsedFrame[]): FlameNode {
  const root: FlameNode = { name: 'all', self: 0, total: 0, children: [] };
  for (const frame of frames) {
    root.total += frame.samples;
    let node = root;
    for (const name of frame.stack) {
      let child = node.children.find((c) => c.name === name);
      if (!child) { child = { name, self: 0, total: 0, children: [] }; node.children.push(child); }
      child.total += frame.samples;
      node = child;
    }
    node.self += frame.samples;
  }
  return root;
}

export interface FlatFlameNode {
  node: FlameNode;
  depth: number;
  path: string;
}

export function flattenFlameNodes(root: FlameNode, maxNodes = 300): FlatFlameNode[] {
  const out: FlatFlameNode[] = [];
  const walk = (node: FlameNode, depth: number, path: string) => {
    if (out.length >= maxNodes) return;
    out.push({ node, depth, path });
    const sorted = [...node.children].sort((a, b) => b.total - a.total);
    for (const c of sorted) walk(c, depth + 1, path ? path + ';' + c.name : c.name);
  };
  walk(root, 0, root.name);
  return out;
}

export interface MdHotspot {
  method: string;
  value: string;
  pct: string;
}

/** Parse profiler markdown report lines into hotspot rows. */
export function parseMarkdownHotspots(text: string): MdHotspot[] {
  const rows: MdHotspot[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('```') || /^-{3,}/.test(t) || t.startsWith('#')) continue;
    const md = t.match(/^(?:-\s*)?([^|]+?)\s+([0-9.]+%)\s*$/);
    if (md) { rows.push({ method: md[1].trim(), value: md[2].trim(), pct: md[2].trim() }); continue; }
    const pct = t.match(/([0-9.]+%)\s*$/);
    if (pct && t.includes('.')) rows.push({ method: t.replace(/([0-9.]+%)\s*$/, '').trim(), value: pct[1], pct: pct[1] });
  }
  return rows.slice(0, 60);
}

export function parseProfilerStatus(text: string): { active: boolean; event: string | null; lines: string[] } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const active = /profil/i.test(text) && !/not/i.test(text.slice(0, 40));
  const eventMatch = text.match(/event\s*[=:]\s*([A-Za-z0-9_:\-]+)/i);
  return { active, event: eventMatch ? eventMatch[1] : null, lines };
}
