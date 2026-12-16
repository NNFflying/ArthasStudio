import type { ArthasEvent } from './arthas';
import { numValue, strValue } from './observation';

// ---------- command builders (P3: classes, runtime, hotswap) ----------

export interface ScForm {
  pattern: string;
  details: boolean;
  fields: boolean;
  regex: boolean;
  classLoader: string;
  limit: string;
}

export function defaultScForm(): ScForm {
  return { pattern: 'com.acme.demo.*', details: true, fields: true, regex: false, classLoader: '', limit: '' };
}

export function buildScCommand(form: ScForm): string {
  const parts = ['sc'];
  if (form.regex) parts.push('-E');
  if (form.details) parts.push('-d');
  if (form.fields) parts.push('-f');
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.limit.trim()) parts.push('-n ' + form.limit.trim());
  parts.push(form.pattern.trim() || '<pattern>');
  return parts.join(' ');
}

export interface SmForm {
  className: string;
  methodPattern: string;
  details: boolean;
  regex: boolean;
  classLoader: string;
  limit: string;
}

export function defaultSmForm(): SmForm {
  return { className: '', methodPattern: '', details: true, regex: false, classLoader: '', limit: '' };
}

export function buildSmCommand(form: SmForm): string {
  const parts = ['sm'];
  if (form.regex) parts.push('-E');
  if (form.details) parts.push('-d');
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.limit.trim()) parts.push('-n ' + form.limit.trim());
  parts.push(form.className.trim() || '<class>');
  if (form.methodPattern.trim()) parts.push(form.methodPattern.trim());
  return parts.join(' ');
}

export function buildJadCommand(className: string, methodName: string, classLoader: string, sourceOnly: boolean): string {
  const parts = ['jad'];
  if (classLoader.trim()) parts.push('-c ' + classLoader.trim());
  if (sourceOnly) parts.push('--source-only');
  parts.push(className.trim() || '<class>');
  if (methodName.trim()) parts.push(methodName.trim());
  return parts.join(' ');
}

export function buildDumpCommand(className: string, outputDir: string, classLoader: string): string {
  const parts = ['dump'];
  if (classLoader.trim()) parts.push('-c ' + classLoader.trim());
  if (outputDir.trim()) parts.push('-d ' + outputDir.trim());
  parts.push(className.trim() || '<class>');
  return parts.join(' ');
}

export interface ThreadForm {
  className?: string;
  n: string;
  id: string;
  state: string;
  blocked: boolean;
  showAll: boolean;
  intervalMs: string;
}

export function buildThreadCommand(form: ThreadForm): string {
  const parts = ['thread'];
  if (form.blocked) parts.push('-b');
  if (form.showAll) parts.push('--all');
  else if (form.id.trim()) parts.push(form.id.trim());
  else {
    if (form.state) parts.push('--state', form.state);
    if (form.n.trim()) parts.push('-n', form.n.trim());
  }
  if (form.intervalMs.trim()) parts.push('-i', form.intervalMs.trim());
  return parts.join(' ');
}

export function buildMemoryCommand(): string {
  return 'memory';
}

export function buildHeapdumpCommand(live: boolean, file: string): string {
  const parts = ['heapdump'];
  if (live) parts.push('--live');
  if (file.trim()) parts.push(file.trim());
  return parts.join(' ');
}

export function buildVmoptionCommand(name?: string, value?: string): string {
  if (!name) return 'vmoption';
  if (value === undefined) return 'vmoption ' + name;
  return 'vmoption ' + name + ' ' + value;
}

export interface McForm {
  sources: string;
  outputDir: string;
  classLoader: string;
}

export function buildMcCommand(form: McForm): string {
  const parts = ['mc'];
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  if (form.outputDir.trim()) parts.push('-d ' + form.outputDir.trim());
  const sources = form.sources.trim();
  if (sources) parts.push(sources);
  return parts.join(' ');
}

export interface RetransformApplyForm {
  classLoader: string;
  classPaths: string;
}

export function buildRetransformApplyCommand(form: RetransformApplyForm): string {
  const parts = ['retransform'];
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  const paths = form.classPaths.trim();
  if (paths) parts.push(paths);
  return parts.join(' ');
}

export function buildRetransformListCommand(): string {
  return 'retransform -l';
}

export function buildRetransformDeleteCommand(id: number): string {
  return 'retransform -d ' + id;
}

export function buildRetransformDeleteAllCommand(): string {
  return 'retransform --deleteAll';
}

export function buildRetransformTriggerCommand(className: string, classLoader?: string): string {
  const parts = ['retransform'];
  if (classLoader && classLoader.trim()) parts.push('-c ' + classLoader.trim());
  parts.push('--classPattern', className.trim() || '<class>');
  return parts.join(' ');
}

export interface RedefineForm {
  classLoader: string;
  classPaths: string;
}

export function buildRedefineCommand(form: RedefineForm): string {
  const parts = ['redefine'];
  if (form.classLoader.trim()) parts.push('-c ' + form.classLoader.trim());
  const paths = form.classPaths.trim();
  if (paths) parts.push(paths);
  return parts.join(' ');
}

export function buildResetCommand(className?: string): string {
  return className && className.trim() ? 'reset ' + className.trim() : 'reset';
}

// ---------- parsers ----------

export interface ScField {
  name: string;
  type: string;
  modifier: string;
  value?: string;
}

export interface ScClass {
  name: string;
  classLoaderHash: string;
  classLoader: string[];
  codeSource: string;
  detailed: boolean;
  modifiers: string;
  superClass: string[];
  interfaces: string[];
  fields: ScField[];
  annotations: string[];
  raw: Record<string, unknown>;
}

export function readScClasses(events: ArthasEvent[]): ScClass[] {
  const list: ScClass[] = [];
  for (const event of events) {
    if (event.type !== 'sc') continue;
    const info = event.classInfo;
    if (!info || typeof info !== 'object') {
      const name = typeof info === 'string' ? info : strValue(event.className) ?? '';
      if (name) list.push({ name, classLoaderHash: '', classLoader: [], codeSource: '', detailed: false, modifiers: '', superClass: [], interfaces: [], fields: [], annotations: [], raw: { raw: info } });
      continue;
    }
    const obj = info as Record<string, unknown>;
    const name = strValue(obj.classInfo) ?? strValue(obj.name) ?? '';
    const fieldsRaw = Array.isArray(obj.fields) ? (obj.fields as Record<string, unknown>[]) : [];
    const fields: ScField[] = fieldsRaw.map((f) => ({
      name: strValue(f.name) ?? '',
      type: strValue(f.type) ?? '',
      modifier: strValue(f.modifier) ?? '',
      value: f.value != null ? String(f.value) : undefined
    }));
    const cls = Array.isArray(obj.classloader) ? (obj.classloader as unknown[]).map(String) : [];
    const supers = Array.isArray(obj.superClass) ? (obj.superClass as unknown[]).map(String) : [];
    const interfaces = Array.isArray(obj.interfaces) ? (obj.interfaces as unknown[]).map(String) : [];
    const annotations = Array.isArray(obj.annotations) ? (obj.annotations as unknown[]).map((a) => (typeof a === 'string' ? a : JSON.stringify(a))) : [];
    list.push({
      name,
      classLoaderHash: strValue(obj.classLoaderHash) ?? '',
      classLoader: cls,
      codeSource: strValue(obj.codeSource) ?? '',
      detailed: Boolean(event.detailed) || Boolean(obj.classInfo),
      modifiers: strValue(obj.modifier) ?? '',
      superClass: supers,
      interfaces,
      fields,
      annotations,
      raw: obj
    });
  }
  return list;
}

export interface SmMethod {
  declaringClass: string;
  methodName: string;
  descriptor: string;
  constructor: boolean;
  modifier: string;
  parameters: string[];
  exceptions: string[];
  annotations: string[];
  classLoaderHash: string;
  returnType?: string;
}

export function readSmMethods(events: ArthasEvent[]): SmMethod[] {
  const methods: SmMethod[] = [];
  for (const event of events) {
    if (event.type !== 'sm') continue;
    const info = event.methodInfo;
    if (info && typeof info === 'object') {
      const obj = info as Record<string, unknown>;
      methods.push({
        declaringClass: strValue(obj.declaringClass) ?? '',
        methodName: strValue(obj.methodName) ?? '',
        descriptor: strValue(obj.descriptor) ?? '',
        constructor: Boolean(obj.constructor),
        modifier: strValue(obj.modifier) ?? '',
        parameters: Array.isArray(obj.parameters) ? (obj.parameters as unknown[]).map(String) : [],
        exceptions: Array.isArray(obj.exceptions) ? (obj.exceptions as unknown[]).map(String) : [],
        annotations: Array.isArray(obj.annotations) ? (obj.annotations as unknown[]).map((a) => (typeof a === 'string' ? a : JSON.stringify(a))) : [],
        classLoaderHash: strValue(obj.classLoaderHash) ?? '',
        returnType: strValue(obj.returnType) ?? undefined
      });
    } else if (typeof info === 'string') {
      methods.push({
        declaringClass: '',
        methodName: info,
        descriptor: '',
        constructor: false,
        modifier: '',
        parameters: [],
        exceptions: [],
        annotations: [],
        classLoaderHash: ''
      });
    }
  }
  return methods;
}

export interface JadResult {
  source: string;
  mappings: Record<string, number>;
}

export function readJad(events: ArthasEvent[]): JadResult | null {
  const event = events.find((e) => e.type === 'jad');
  if (!event) return null;
  const source = strValue(event.source) ?? '';
  const mappings: Record<string, number> = {};
  if (event.mappings && typeof event.mappings === 'object') {
    for (const [key, value] of Object.entries(event.mappings as Record<string, unknown>)) {
      const line = numValue(value);
      if (line != null) mappings[key] = line;
    }
  }
  return { source, mappings };
}

export interface DumpClassFile {
  name: string;
  location: string;
  classLoaderHash: string;
}

export function readDumpFiles(events: ArthasEvent[]): DumpClassFile[] {
  const files: DumpClassFile[] = [];
  for (const event of events) {
    if (event.type !== 'dump') continue;
    const dumped = Array.isArray(event.dumpedClasses) ? (event.dumpedClasses as Record<string, unknown>[]) : [];
    for (const item of dumped) {
      files.push({
        name: strValue(item.name) ?? '',
        location: strValue(item.location) ?? '',
        classLoaderHash: strValue(item.classLoaderHash) ?? ''
      });
    }
  }
  return files;
}

export interface McResult {
  files: string[];
  message: string | null;
}

export function readMc(events: ArthasEvent[]): McResult {
  const files: string[] = [];
  let message: string | null = null;
  for (const event of events) {
    if (event.type === 'mc' && Array.isArray(event.files)) {
      files.push(...(event.files as unknown[]).map(String));
    }
    if (event.type === 'message' && typeof event.message === 'string' && !event.message.toLowerCase().startsWith('welcome')) {
      message = event.message;
    }
  }
  return { files, message };
}

export interface RetransformEntry {
  id: number | null;
  className: string;
  hashCode: string;
  transformCount: number | null;
}

export interface RetransformResult {
  entries: RetransformEntry[];
  ids: number[];
  classes: string[];
  count: number | null;
  hasEntryList: boolean;
}

export function readRetransform(events: ArthasEvent[]): RetransformResult {
  const entries: RetransformEntry[] = [];
  const ids: number[] = [];
  const classes: string[] = [];
  let count: number | null = null;
  let hasEntryList = false;
  for (const event of events) {
    if (event.type !== 'retransform') continue;
    if (Array.isArray(event.retransformEntries)) {
      hasEntryList = true;
      for (const raw of event.retransformEntries as Record<string, unknown>[]) {
        entries.push({
          id: numValue(raw.id),
          className: strValue(raw.className) ?? '',
          hashCode: strValue(raw.hashCode) ?? '',
          transformCount: numValue(raw.transformCount)
        });
      }
    }
    if (Array.isArray(event.ids)) ids.push(...(event.ids as unknown[]).map((v) => numValue(v)).filter((v): v is number => v != null));
    if (Array.isArray(event.retransformClasses)) classes.push(...(event.retransformClasses as unknown[]).map(String));
    const c = numValue(event.retransformCount);
    if (c != null) count = c;
  }
  return { entries, ids, classes, count, hasEntryList };
}

export interface RedefineResult {
  classes: string[];
  count: number | null;
}

export function readRedefine(events: ArthasEvent[]): RedefineResult {
  const classes: string[] = [];
  let count: number | null = null;
  for (const event of events) {
    if (event.type !== 'redefine') continue;
    if (Array.isArray(event.redefinedClasses)) classes.push(...(event.redefinedClasses as unknown[]).map(String));
    const c = numValue(event.redefinitionCount);
    if (c != null) count = c;
  }
  return { classes, count };
}

export interface ResetAffect {
  classCount: number;
  methodCount: number;
  listenerId: number;
  cost: number;
}

export function readReset(events: ArthasEvent[]): ResetAffect | null {
  const event = events.find((e) => e.type === 'reset');
  if (!event || !event.affect || typeof event.affect !== 'object') return null;
  const a = event.affect as Record<string, unknown>;
  return {
    classCount: numValue(a.classCount) ?? 0,
    methodCount: numValue(a.methodCount) ?? 0,
    listenerId: numValue(a.listenerId) ?? 0,
    cost: numValue(a.cost) ?? 0
  };
}

export interface StackFrame {
  className: string;
  methodName: string;
  fileName: string;
  lineNumber: number;
}

export interface ThreadInfo {
  id: number | null;
  name: string;
  state: string;
  cpu: number;
  time: number;
  deltaTime: number;
  daemon: boolean;
  priority: number | null;
  group: string;
  interrupted: boolean;
  inNative: boolean;
  lockName: string;
  blockedCount: number;
  waitedCount: number;
  stackTrace: StackFrame[];
}

export function readThreads(events: ArthasEvent[]): ThreadInfo[] {
  const threads: ThreadInfo[] = [];
  for (const event of events) {
    if (event.type !== 'thread') continue;
    const rawList = Array.isArray(event.busyThreads) ? (event.busyThreads as Record<string, unknown>[]) : Array.isArray((event as Record<string, unknown>).threads) ? ((event as Record<string, unknown>).threads as Record<string, unknown>[]) : [];
    for (const raw of rawList) {
      const frames = Array.isArray(raw.stackTrace) ? (raw.stackTrace as Record<string, unknown>[]) : [];
      threads.push({
        id: numValue(raw.id),
        name: strValue(raw.name) ?? '(unnamed)',
        state: strValue(raw.state) ?? 'UNKNOWN',
        cpu: numValue(raw.cpu) ?? 0,
        time: numValue(raw.time) ?? 0,
        deltaTime: numValue(raw.deltaTime) ?? 0,
        daemon: Boolean(raw.daemon),
        priority: numValue(raw.priority),
        group: strValue(raw.group) ?? '',
        interrupted: Boolean(raw.interrupted),
        inNative: Boolean(raw.inNative),
        lockName: strValue(raw.lockName) ?? '',
        blockedCount: numValue(raw.blockedCount) ?? 0,
        waitedCount: numValue(raw.waitedCount) ?? 0,
        stackTrace: frames.map((f) => ({
          className: strValue(f.className) ?? '',
          methodName: strValue(f.methodName) ?? '',
          fileName: strValue(f.fileName) ?? '',
          lineNumber: numValue(f.lineNumber) ?? -1
        }))
      });
    }
  }
  return threads;
}

export interface MemoryPoolInfo {
  name: string;
  used: number;
  total: number;
  max: number | null;
}

export interface MemorySnapshot {
  heap: MemoryPoolInfo[];
  nonheap: MemoryPoolInfo[];
}

function readPool(raw: Record<string, unknown>): MemoryPoolInfo {
  const max = numValue(raw.max);
  return {
    name: strValue(raw.name) ?? '',
    used: numValue(raw.used) ?? 0,
    total: numValue(raw.total) ?? 0,
    max: max != null && max > 0 ? max : null
  };
}

export function readMemory(events: ArthasEvent[]): MemorySnapshot | null {
  const event = events.find((e) => e.type === 'memory' || e.type === 'dashboard');
  if (!event) return null;
  const mem = event.memoryInfo as Record<string, unknown> | undefined;
  if (!mem) return null;
  const heap = Array.isArray(mem.heap) ? (mem.heap as Record<string, unknown>[]) : [];
  const nonheap = Array.isArray(mem.nonheap) ? (mem.nonheap as Record<string, unknown>[]) : [];
  return { heap: heap.map(readPool), nonheap: nonheap.map(readPool) };
}

export interface VmOptionInfo {
  name: string;
  value: string;
  origin: string;
  writeable: boolean;
}

export function readVmOptions(events: ArthasEvent[]): VmOptionInfo[] {
  const list: VmOptionInfo[] = [];
  for (const event of events) {
    if (event.type !== 'vmoption') continue;
    if (Array.isArray(event.vmOptions)) {
      for (const raw of event.vmOptions as Record<string, unknown>[]) {
        list.push({
          name: strValue(raw.name) ?? '',
          value: raw.value != null ? String(raw.value) : '',
          origin: strValue(raw.origin) ?? '',
          writeable: Boolean(raw.writeable)
        });
      }
    }
  }
  return list;
}

export interface HeapdumpResult {
  dumpFile: string;
  live: boolean;
  message: string | null;
}

export function readHeapdump(events: ArthasEvent[]): HeapdumpResult | null {
  for (const event of events) {
    if (event.type === 'heapdump' && typeof event.dumpFile === 'string') {
      const message = events.find((e) => e.type === 'message' && typeof e.message === 'string' && !e.message.toLowerCase().startsWith('welcome'));
      return { dumpFile: event.dumpFile, live: Boolean(event.live), message: message && typeof message.message === 'string' ? message.message : null };
    }
  }
  return null;
}

/** Extract first human-readable error from exec results, or null when status code is 0. */
export function execStatusError(events: ArthasEvent[]): string | null {
  const status = events.find((e) => e.type === 'status');
  const code = status && typeof status.statusCode === 'number' ? status.statusCode : 0;
  if (code === 0) return null;
  const message = status && typeof status.message === 'string' && status.message ? status.message : '命令返回状态码 ' + code;
  // eslint-disable-next-line no-control-regex
  return message.replace(/\u001b\[[0-9;]*m/g, '');
}
