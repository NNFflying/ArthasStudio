import { isTauriRuntime, saveDownload } from './arthas';
import type { ArthasEvent } from './arthas';

// ---------- OGNL text value parser (used by watch / line / tt views) ----------

export interface OgnlNode {
  id: string;
  label: string;
  /** Leaf text for scalar/leaf values; undefined when node has children. */
  text?: string;
  children: OgnlNode[];
  /** True when the raw text looked malformed and was kept as a leaf. */
  raw?: boolean;
}

let nodeSeq = 0;
function nextId(prefix: string): string {
  return prefix + '-' + (++nodeSeq);
}

function skipWs(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function findMatchingBracket(text: string, openIndex: number): number {
  let depth = 0;
  let inString = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== '\\') inString = !inString;
    if (inString) continue;
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

interface SplitPart {
  key?: string;
  valueText: string;
}

function splitTopLevel(text: string): SplitPart[] {
  const parts: SplitPart[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  const push = (segment: string) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    const eq = findTopLevelSeparator(trimmed, '=');
    const colon = eq < 0 ? findTopLevelSeparator(trimmed, ':') : -1;
    const sep = eq >= 0 ? eq : colon;
    if (sep > 0 && sep < trimmed.length - 1) {
      const key = trimmed.slice(0, sep).trim();
      const value = trimmed.slice(sep + 1).trim();
      if (key && value) {
        parts.push({ key, valueText: value });
        return;
      }
    }
    parts.push({ valueText: trimmed });
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== '\\') inString = !inString;
    if (inString) continue;
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      push(text.slice(start, i));
      start = i + 1;
    }
  }
  push(text.slice(start));
  return parts;
}

function findTopLevelSeparator(text: string, sep: string): number {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== '\\') inString = !inString;
    if (inString) continue;
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0) return i;
  }
  return -1;
}

function parseNodeFromText(valueText: string, depth: number): OgnlNode {
  const text = valueText.trim();
  if (!text) return { id: nextId('n'), label: '', text: '', children: [] };
  if (text.startsWith('@') && !text.includes(' ') && !text.includes('=') && !text.includes('[')) {
    return { id: nextId('n'), label: text, text: text, children: [] };
  }
  const at = text.indexOf('@');
  const bracket = text.indexOf('[', 0);
  // Only treat as typed container when the @type[...] spans the whole value.
  if (at === 0 && bracket > 1) {
    let typeEnd = bracket;
    let typeLabel = text.slice(0, typeEnd);
    let open = typeEnd;
    // Array type: @Object[][  -> type label includes "[]"
    while (text[open] === '[' && text[open + 1] === ']' && text[open + 2] === '[') {
      typeLabel += '[]';
      open += 2;
    }
    if (text[open] === '[') {
      const close = findMatchingBracket(text, open);
      if (close === text.length - 1 || findMatchingBracket(text, open) > 0) {
        const inner = text.slice(open + 1, close);
        if (depth > 10) {
          return { id: nextId('n'), label: typeLabel, text: inner, children: [], raw: true };
        }
        const parts = splitTopLevel(inner);
        const children: OgnlNode[] = parts.map((part) => {
          const child = parseNodeFromText(part.valueText, depth + 1);
          if (part.key) child.label = part.key + (child.label.startsWith('@') ? ' = ' + child.label : '');
          else if (part.key) child.label = part.key;
          return child;
        });
        // When part.key exists, the label we assigned must not lose the child label. Keep key as separate field via label prefix.
        return { id: nextId('n'), label: typeLabel, children };
      }
    }
  }
  if (text.startsWith('@{') && text.endsWith('}')) {
    const inner = text.slice(2, -1);
    const parts = splitTopLevel(inner.replace(/;/g, ','));
    return {
      id: nextId('n'),
      label: 'POJO',
      children: parts.map((part) => {
        const child = parseNodeFromText(part.valueText, depth + 1);
        if (part.key) child.label = part.key + (child.label.startsWith('@') ? ' = ' + child.label : '');
        return child;
      })
    };
  }
  return { id: nextId('n'), label: text, text, children: [] };
}

export function parseOgnlValue(value: string): OgnlNode {
  const trimmed = value.trim();
  if (!trimmed) return { id: nextId('n'), label: '(empty)', text: '', children: [] };
  try {
    return parseNodeFromText(trimmed, 0);
  } catch {
    return { id: nextId('n'), label: trimmed, text: trimmed, children: [], raw: true };
  }
}

export function ognlTreeText(node: OgnlNode, indent = ''): string {
  if (node.children.length === 0) {
    return node.label && node.label !== node.text ? node.label + ': ' + (node.text ?? '') : (node.text ?? node.label);
  }
  const kids = node.children.map((child) => indent + '  ' + ognlTreeText(child, indent + '  '));
  return node.label + ' [\n' + kids.join('\n') + '\n' + indent + ']';
}

// ---------- command builders ----------

export interface WatchForm {
  className: string;
  methodName: string;
  condition: string;
  express: string;
  before: boolean;
  exception: boolean;
  success: boolean;
  finish: boolean;
  expand: number;
  limit: string;
  classLoader: string;
  maxMatch: string;
  regex: boolean;
  verbose: boolean;
}

export function defaultWatchForm(): WatchForm {
  return {
    className: '',
    methodName: '',
    condition: '',
    express: '{params, returnObj, throwExp}',
    before: false,
    exception: false,
    success: false,
    finish: true,
    expand: 2,
    limit: '20',
    classLoader: '',
    maxMatch: '',
    regex: false,
    verbose: false
  };
}

export function quoteArg(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function buildWatchCommand(form: WatchForm): string {
  const parts = ['watch'];
  if (form.regex) parts.push('-E');
  if (form.before || form.exception || form.success || form.finish) {
    if (form.before) parts.push('-b');
    if (form.exception) parts.push('-e');
    if (form.success) parts.push('-s');
    if (form.finish) parts.push('-f');
  }
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.maxMatch.trim()) parts.push('-m ' + form.maxMatch.trim());
  parts.push(form.className.trim() || '<class>');
  parts.push(form.methodName.trim() || '<method>');
  if (form.condition.trim()) parts.push(quoteArg(form.condition.trim()));
  parts.push(quoteArg(form.express.trim() || '{params, returnObj, throwExp}'));
  parts.push('-x ' + form.expand);
  if (form.limit.trim()) parts.push('-n ' + form.limit.trim());
  if (form.verbose) parts.push('-v');
  return parts.join(' ');
}

export interface TraceForm {
  className: string;
  methodName: string;
  condition: string;
  costThreshold: string;
  expand: number;
  limit: string;
  skipJdk: boolean;
  verbose: boolean;
  excludeClass: string;
  classLoader: string;
  maxMatch: string;
  regex: boolean;
}

export function defaultTraceForm(): TraceForm {
  return {
    className: '',
    methodName: '',
    condition: '',
    costThreshold: '',
    expand: 1,
    limit: '10',
    skipJdk: false,
    verbose: false,
    excludeClass: '',
    classLoader: '',
    maxMatch: '',
    regex: false
  };
}

export function buildTraceCommand(form: TraceForm): string {
  const parts = ['trace'];
  if (form.regex) parts.push('-E');
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.maxMatch.trim()) parts.push('-m ' + form.maxMatch.trim());
  parts.push('-n ' + (form.limit.trim() || '10'));
  // Note: trace in Arthas 4.3.6 rejects -x (No class or method is affected); it has no expand option.
  if (form.skipJdk) parts.push('--skipJDKMethod true');
  if (form.excludeClass.trim()) parts.push('--exclude-class-pattern ' + form.excludeClass.trim());
  parts.push(form.className.trim() || '<class>');
  parts.push(form.methodName.trim() || '<method>');
  const cond = form.condition.trim();
  const cost = form.costThreshold.trim();
  let finalCond = cond;
  if (cost && /^\d+$/.test(cost)) {
    finalCond = cond ? '(' + cond + ') && #cost > ' + cost : '#cost > ' + cost;
  }
  if (finalCond) parts.push(quoteArg(finalCond));
  if (form.verbose) parts.push('-v');
  return parts.join(' ');
}

export interface StackForm {
  className: string;
  methodName: string;
  condition: string;
  limit: string;
  classLoader: string;
  maxMatch: string;
  regex: boolean;
}

export function defaultStackForm(): StackForm {
  return { className: '', methodName: '', condition: '', limit: '5', classLoader: '', maxMatch: '', regex: false };
}

export function buildStackCommand(form: StackForm): string {
  const parts = ['stack'];
  if (form.regex) parts.push('-E');
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.maxMatch.trim()) parts.push('-m ' + form.maxMatch.trim());
  parts.push('-n ' + (form.limit.trim() || '5'));
  parts.push(form.className.trim() || '<class>');
  parts.push(form.methodName.trim() || '<method>');
  if (form.condition.trim()) parts.push(quoteArg(form.condition.trim()));
  return parts.join(' ');
}

export interface MonitorForm {
  className: string;
  methodName: string;
  condition: string;
  cycles: string;
  intervalSeconds: string;
  limit: string;
  before: boolean;
  regex: boolean;
}

export function defaultMonitorForm(): MonitorForm {
  return { className: '', methodName: '', condition: '', cycles: '5', intervalSeconds: '5', limit: '3', before: false, regex: false };
}

export function buildMonitorCommand(form: MonitorForm): string {
  const parts = ['monitor'];
  if (form.regex) parts.push('-E');
  if (form.before) parts.push('-b');
  parts.push('-c ' + (form.cycles.trim() || '5'));
  parts.push('-i ' + (form.intervalSeconds.trim() || '5'));
  parts.push('-n ' + (form.limit.trim() || '3'));
  parts.push(form.className.trim() || '<class>');
  parts.push(form.methodName.trim() || '<method>');
  if (form.condition.trim()) parts.push(quoteArg(form.condition.trim()));
  return parts.join(' ');
}

export interface TtRecordForm {
  className: string;
  methodName: string;
  condition: string;
  limit: string;
  cycles: string;
  regex: boolean;
  maxMatch: string;
}

export function defaultTtRecordForm(): TtRecordForm {
  return { className: '', methodName: '', condition: '', limit: '10', cycles: '', regex: false, maxMatch: '' };
}

export function buildTtRecordCommand(form: TtRecordForm): string {
  const parts = ['tt', '-t'];
  if (form.regex) parts.push('-E');
  if (form.cycles.trim()) parts.push('-c ' + form.cycles.trim());
  if (form.maxMatch.trim()) parts.push('-m ' + form.maxMatch.trim());
  parts.push('-n ' + (form.limit.trim() || '10'));
  parts.push(form.className.trim() || '<class>');
  parts.push(form.methodName.trim() || '<method>');
  if (form.condition.trim()) parts.push(quoteArg(form.condition.trim()));
  return parts.join(' ');
}

export function buildLineListCommand(className: string, methodName: string, desc?: string): string {
  const parts = ['line', '--list-lines', '--class', className.trim(), '--method', methodName.trim()];
  if (desc) parts.push('--desc', desc.trim());
  return parts.join(' ');
}

export interface LineForm {
  className: string;
  methodName: string;
  methodDesc: string;
  lines: number[];
  express: string;
  condition: string;
  limit: string;
  expand: number;
  stack: boolean;
  stackDepth: string;
  classLoader: string;
  maxMatch: string;
}

export function defaultLineForm(): LineForm {
  return {
    className: '',
    methodName: '',
    methodDesc: '',
    lines: [],
    express: '{params, localVarMap}',
    condition: '',
    limit: '10',
    expand: 2,
    stack: false,
    stackDepth: '10',
    classLoader: '',
    maxMatch: ''
  };
}

export function buildLineCommand(form: LineForm): string {
  const parts = ['line', '--class', form.className.trim() || '<class>', '--method', form.methodName.trim() || '<method>'];
  if (form.methodDesc) parts.push('--desc', quoteArg(form.methodDesc));
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.maxMatch.trim()) parts.push('-m ' + form.maxMatch.trim());
  parts.push('--line', form.lines.join(',') || '<lines>');
  parts.push('--express', quoteArg(form.express.trim() || '{params, localVarMap}'));
  if (form.condition.trim()) parts.push('--condition', quoteArg(form.condition.trim()));
  parts.push('-n ' + (form.limit.trim() || '10'));
  parts.push('-x ' + form.expand);
  if (form.stack) parts.push('--stack', '--stack-depth', form.stackDepth.trim() || '10');
  return parts.join(' ');
}

// ---------- stats & export helpers ----------

export interface DurationStats {
  count: number;
  min: number;
  avg: number;
  p95: number;
  max: number;
  histogram: { from: number; to: number; count: number }[];
}

export function durationStats(values: number[], bins = 12): DurationStats {
  if (values.length === 0) return { count: 0, min: 0, avg: 0, p95: 0, max: 0, histogram: [] };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const span = max - min || 1;
  const histogram = Array.from({ length: bins }, (_, i) => ({
    from: min + (span * i) / bins,
    to: min + (span * (i + 1)) / bins,
    count: 0
  }));
  for (const value of sorted) {
    const idx = Math.min(bins - 1, Math.floor(((value - min) / span) * bins));
    histogram[idx].count += 1;
  }
  return { count: values.length, min, avg: sum / values.length, p95: sorted[p95Index], max, histogram };
}

function downloadViaBrowser(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(filename: string, content: string, mime = 'application/json'): void {
  if (!isTauriRuntime()) {
    downloadViaBrowser(filename, content, mime);
    return;
  }
  void saveDownload(filename, content, false).catch(() => {
    downloadViaBrowser(filename, content, mime);
  });
}

export function toCsv(rows: string[][]): string {
  return rows
    .map((row) => row.map((cell) => '"' + String(cell ?? '').replace(/"/g, '""') + '"').join(','))
    .join('\r\n');
}

// ---------- shared event readers ----------

export function numValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function strValue(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export interface WatchHit {
  index: number;
  accessPoint: string;
  cost: number;
  rawCost: number;
  timestamp: string;
  className: string;
  methodName: string;
  value: string;
  isException: boolean;
  threadName?: string;
}

export function watchCostMs(accessPoint: string, cost: number): number {
  if (accessPoint === 'AtExceptionExit' && cost > 1000000) return cost / 1e6;
  return cost;
}

export function readWatchHits(events: ArthasEvent[]): WatchHit[] {
  const hits: WatchHit[] = [];
  let index = 0;
  for (const event of events) {
    if (event.type !== 'watch') continue;
    index += 1;
    const accessPoint = strValue(event.accessPoint) ?? 'AtExit';
    const rawCost = numValue(event.cost) ?? 0;
    const value = strValue(event.value) ?? JSON.stringify(event.value ?? '');
    hits.push({
      index,
      accessPoint,
      cost: watchCostMs(accessPoint, rawCost),
      rawCost,
      timestamp: strValue(event.ts) ?? '',
      className: strValue(event.className) ?? '',
      methodName: strValue(event.methodName) ?? '',
      value,
      isException: accessPoint === 'AtExceptionExit' || /Exception|Throwable|Error/.test(value),
      threadName: strValue(event.threadName) ?? undefined
    });
  }
  return hits;
}

export function shortClass(name: string): string {
  if (!name) return '';
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1) : name;
}
