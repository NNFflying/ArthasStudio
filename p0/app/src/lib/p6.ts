import type { ArthasEvent } from './arthas';
import { numValue, strValue } from './observation';

// ---------- property tables (sysprop / sysenv) ----------

export interface PropEntry { key: string; value: string; }

export function readProps(events: ArthasEvent[]): PropEntry[] {
  const out: PropEntry[] = [];
  for (const event of events) {
    if (event.type !== 'sysprop' && event.type !== 'sysenv') continue;
    const map = (event.type === 'sysprop' ? event.props : event.env) as Record<string, unknown> | undefined;
    if (!map || typeof map !== 'object') continue;
    for (const [key, value] of Object.entries(map)) {
      out.push({ key, value: value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value) });
    }
  }
  return out;
}

const SECRET_PATTERN = /(password|passwd|token|secret|credential|api[_-]?key|access[_-]?key|private[_-]?key|auth)/i;

export function isSensitiveKey(key: string): boolean {
  return SECRET_PATTERN.test(key);
}

export function buildSyspropCommand(name?: string, value?: string): string {
  if (!name) return 'sysprop';
  if (value === undefined) return 'sysprop ' + name;
  return 'sysprop ' + name + ' ' + value;
}

export function buildSysenvCommand(): string {
  return 'sysenv';
}

// ---------- logger ----------

export interface LoggerInfo {
  name: string;
  loggerClass: string;
  codeSource: string;
  level: string;
  effectiveLevel: string;
  additivity: boolean;
  classLoaderHash: string;
  appenders: { name: string; appenderClass: string; target: string }[];
}

export function readLoggers(events: ArthasEvent[]): LoggerInfo[] {
  const out: LoggerInfo[] = [];
  for (const event of events) {
    if (event.type !== 'logger') continue;
    const map = event.loggerInfoMap as Record<string, unknown> | undefined;
    if (!map || typeof map !== 'object') continue;
    for (const [key, raw] of Object.entries(map)) {
      const info = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const appenders = Array.isArray(info.appenders) ? (info.appenders as Record<string, unknown>[]) : [];
      out.push({
        name: strValue(info.name) ?? key,
        loggerClass: strValue(info.class) ?? '',
        codeSource: strValue(info.codeSource) ?? '',
        level: String(info.level ?? ''),
        effectiveLevel: String(info.effectiveLevel ?? ''),
        additivity: Boolean(info.additivity),
        classLoaderHash: strValue(info.classLoaderHash) ?? '',
        appenders: appenders.map((a) => ({
          name: strValue(a.name) ?? '',
          appenderClass: strValue(a.class) ?? '',
          target: strValue(a.target) ?? ''
        }))
      });
    }
  }
  return out;
}

export const LOGGER_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'OFF'] as const;

export function buildLoggerCommand(name?: string, level?: string): string {
  if (!name) return 'logger';
  if (!level) return 'logger --name ' + quoteArg(name);
  return 'logger --name ' + quoteArg(name) + ' --level ' + level;
}

export function quoteArg(value: string): string {
  return "'" + value.replace(/'/g, '') + "'";
}

// ---------- options ----------

export interface GlobalOption {
  name: string;
  value: string;
  summary: string;
  description: string;
  type: string;
  level: number;
}

export function readOptions(events: ArthasEvent[]): GlobalOption[] {
  const out: GlobalOption[] = [];
  for (const event of events) {
    if (event.type !== 'options') continue;
    if (Array.isArray(event.options)) {
      for (const raw of event.options as Record<string, unknown>[]) {
        out.push({
          name: strValue(raw.name) ?? '',
          value: String(raw.value ?? ''),
          summary: strValue(raw.summary) ?? '',
          description: strValue(raw.description) ?? '',
          type: strValue(raw.type) ?? '',
          level: numValue(raw.level) ?? 1
        });
      }
    }
  }
  return out;
}

export function buildOptionCommand(name: string, value: string): string {
  return 'options ' + name + ' ' + value;
}

export interface OptionChange { name: string; beforeValue: string; afterValue: string; }

export function readOptionChange(events: ArthasEvent[]): OptionChange | null {
  for (const event of events) {
    if (event.type !== 'options') continue;
    const change = event.changeResult as Record<string, unknown> | undefined;
    if (change) {
      return {
        name: strValue(change.name) ?? '',
        beforeValue: String(change.beforeValue ?? ''),
        afterValue: String(change.afterValue ?? '')
      };
    }
  }
  return null;
}

export const UNSAFE_OPTION = 'unsafe';

export function isHighRiskOption(name: string): boolean {
  return name === UNSAFE_OPTION;
}

// ---------- mbean ----------

export interface MBeanAttribute { name: string; value: string; }
export interface MBeanEntry { objectName: string; attributes: MBeanAttribute[]; }

export function readMBeans(events: ArthasEvent[]): MBeanEntry[] {
  const out: MBeanEntry[] = [];
  for (const event of events) {
    if (event.type !== 'mbean') continue;
    const map = event.mbeanAttribute as Record<string, unknown> | undefined;
    if (map && typeof map === 'object') {
      for (const [objectName, raw] of Object.entries(map)) {
        const attrs = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
        out.push({
          objectName,
          attributes: attrs.map((a) => ({ name: strValue(a.name) ?? '', value: a.value == null ? '' : String(a.value) }))
        });
      }
      continue;
    }
    const single = event.objectName as unknown;
    if (typeof single === 'string') {
      out.push({ objectName: single, attributes: [] });
    }
  }
  return out;
}

export function buildMBeanCommand(namePattern: string, attributePattern?: string, metadata?: boolean): string {
  const parts = ['mbean'];
  if (metadata) parts.push('-m');
  if (namePattern.trim()) parts.push(namePattern.trim());
  if (attributePattern && attributePattern.trim()) parts.push(attributePattern.trim());
  return parts.join(' ');
}

// ---------- perfcounter ----------

export interface PerfCounter { name: string; value: string; unit: string; variability: string; }

export function readPerfCounters(events: ArthasEvent[]): PerfCounter[] {
  const out: PerfCounter[] = [];
  for (const event of events) {
    if (event.type !== 'perfcounter') continue;
    const list = Array.isArray(event.counters) ? (event.counters as Record<string, unknown>[]) : Array.isArray(event.perfCounters) ? (event.perfCounters as Record<string, unknown>[]) : [];
    for (const raw of list) {
      out.push({
        name: strValue(raw.name) ?? '',
        value: raw.value == null ? '' : String(raw.value),
        unit: strValue(raw.unit) ?? '',
        variability: strValue(raw.variability) ?? ''
      });
    }
  }
  return out;
}

export function perfcounterHint(): string {
  return 'perfcounter 依赖 jdk.internal.perf 计数器；JDK 9+ 需在目标 JVM 启动时添加 --add-opens java.base/jdk.internal.perf=ALL-UNNAMED 等参数，否则 Arthas 只返回状态错误。';
}

// ---------- classloader ----------

export interface ClassLoaderInfo {
  hash: string;
  name: string;
  parent: string;
  loadedCount: number;
  children: ClassLoaderInfo[];
}

function readClassLoaderNode(raw: Record<string, unknown>): ClassLoaderInfo {
  const childrenRaw = Array.isArray(raw.children) ? (raw.children as unknown[]) : [];
  return {
    hash: strValue(raw.hash) ?? '',
    name: strValue(raw.name) ?? '',
    parent: strValue(raw.parent) ?? '',
    loadedCount: numValue(raw.loadedCount) ?? 0,
    children: childrenRaw
      .map((c) => (c && typeof c === 'object' ? readClassLoaderNode(c as Record<string, unknown>) : null))
      .filter((c): c is ClassLoaderInfo => Boolean(c))
  };
}

export interface ClassLoaderResult {
  classLoaders: ClassLoaderInfo[];
  urls: string[];
  tree: boolean;
}

export function readClassLoaders(events: ArthasEvent[]): ClassLoaderResult {
  const classLoaders: ClassLoaderInfo[] = [];
  const urls: string[] = [];
  let tree = false;
  for (const event of events) {
    if (event.type !== 'classloader') continue;
    if (event.tree === true) tree = true;
    if (Array.isArray(event.classLoaders)) {
      for (const raw of event.classLoaders as Record<string, unknown>[]) {
        classLoaders.push(readClassLoaderNode(raw));
      }
    }
    if (Array.isArray(event.urls)) urls.push(...(event.urls as unknown[]).map(String));
  }
  return { classLoaders, urls, tree };
}

export function buildClassLoaderCommand(mode: 'list' | 'tree' | 'urls' | 'stats' | 'resources', options: { classLoader?: string; resource?: string; className?: string; limit?: string }): string {
  const parts = ['classloader'];
  if (mode === 'list') parts.push('-l');
  if (mode === 'tree') parts.push('-t');
  if (mode === 'stats') parts.push('-a');
  if (mode === 'resources') {
    parts.push('-r');
    if (options.resource) parts.push(options.resource);
  }
  if (options.className) parts.push('--class', options.className);
  if (options.classLoader) parts.push('-c', options.classLoader);
  if (options.limit) parts.push('-n', options.limit);
  return parts.join(' ');
}

// ---------- vmtool ----------

export type VmtoolAction = 'getInstances' | 'forceGc' | 'heapAnalyze' | 'referenceAnalyze' | 'interruptThread' | 'mallocTrim' | 'mallocStats';

export interface VmtoolForm {
  action: VmtoolAction;
  className: string;
  limit: string;
  expand: string;
  express: string;
  classLoader: string;
  classNum: string;
  objectNum: string;
  backtraceNum: string;
  threadId: string;
}

export function defaultVmtoolForm(): VmtoolForm {
  return { action: 'getInstances', className: '', limit: '10', expand: '1', express: '', classLoader: '', classNum: '', objectNum: '', backtraceNum: '', threadId: '' };
}

export function buildVmtoolCommand(form: VmtoolForm): string {
  const parts = ['vmtool', '--action', form.action];
  if (form.className.trim()) parts.push('--className', form.className.trim());
  if (form.limit.trim()) parts.push('--limit', form.limit.trim());
  if (form.expand.trim()) parts.push('-x', form.expand.trim());
  if (form.express.trim()) parts.push('--express', quoteArg(form.express.trim()));
  if (form.classLoader.trim()) parts.push('-c', form.classLoader.trim());
  if (form.classNum.trim()) parts.push('--classNum', form.classNum.trim());
  if (form.objectNum.trim()) parts.push('--objectNum', form.objectNum.trim());
  if (form.backtraceNum.trim()) parts.push('--backtraceNum', form.backtraceNum.trim());
  if (form.threadId.trim()) parts.push('-t', form.threadId.trim());
  return parts.join(' ');
}

export function readVmtoolValue(events: ArthasEvent[]): string | null {
  for (const event of events) {
    if (event.type === 'vmtool' && typeof event.value === 'string') return event.value;
    if (event.type === 'vmtool' && typeof event.result === 'string') return event.result;
  }
  return null;
}

export const VMTOOL_DANGEROUS: VmtoolAction[] = ['forceGc', 'interruptThread'];
export const VMTOOL_HEAVY: VmtoolAction[] = ['heapAnalyze', 'referenceAnalyze'];

// ---------- ognl / getstatic ----------

export function buildOgnlCommand(express: string, classLoader?: string, expand?: string): string {
  const parts = ['ognl'];
  if (classLoader && classLoader.trim()) parts.push('-c', classLoader.trim());
  if (expand && expand.trim()) parts.push('-x', expand.trim());
  parts.push(quoteArg(express.trim() || '@java.lang.System@getProperty("java.version")'));
  return parts.join(' ');
}

export function readOgnlValue(events: ArthasEvent[]): string | null {
  for (const event of events) {
    if (event.type === 'ognl' && typeof event.value === 'string') return event.value;
  }
  return null;
}

export function buildGetstaticCommand(className: string, fieldName: string, express?: string): string {
  const parts = ['getstatic'];
  parts.push(className.trim() || '<class>');
  parts.push(fieldName.trim() || '<field>');
  if (express && express.trim()) parts.push(quoteArg(express.trim()));
  return parts.join(' ');
}

export function readGetstatic(events: ArthasEvent[]): { fieldName: string; field: string } | null {
  for (const event of events) {
    if (event.type !== 'getstatic') continue;
    return { fieldName: strValue(event.fieldName) ?? '', field: strValue(event.field) ?? '' };
  }
  return null;
}

// ---------- toolbox ----------

export function buildBase64Command(mode: 'encode' | 'decode', input: string, output: string): string {
  const parts = ['base64'];
  if (mode === 'decode') parts.push('-d');
  if (input.trim()) parts.push('-i', input.trim());
  if (output.trim()) parts.push('-o', output.trim());
  return parts.join(' ');
}

export function buildCatCommand(file: string, encoding?: string): string {
  const parts = ['cat'];
  if (encoding && encoding.trim()) parts.push('--encoding', encoding.trim());
  if (file.trim()) parts.push(file.trim());
  return parts.join(' ');
}

export function buildEchoCommand(message: string): string {
  return 'echo ' + message;
}

export function buildTeeCommand(file: string, append: boolean, pipeline: string): string {
  const parts: string[] = [];
  if (pipeline.trim()) parts.push(pipeline.trim());
  parts.push('tee');
  if (append) parts.push('-a');
  if (file.trim()) parts.push(file.trim());
  return parts.join(' | ');
}

export interface GrepForm { pattern: string; ignoreCase: boolean; invert: boolean; lineNumber: boolean; count: boolean; regex: boolean; context: string; pipeline: string; }

export function defaultGrepForm(): GrepForm { return { pattern: '', ignoreCase: false, invert: false, lineNumber: false, count: false, regex: false, context: '', pipeline: 'sysprop' }; }

export function buildGrepCommand(form: GrepForm): string {
  const parts: string[] = [];
  if (form.pipeline.trim()) parts.push(form.pipeline.trim());
  parts.push('grep');
  if (form.ignoreCase) parts.push('-i');
  if (form.invert) parts.push('-v');
  if (form.lineNumber) parts.push('-n');
  if (form.count) parts.push('-c');
  if (form.regex) parts.push('-e');
  if (form.context.trim()) parts.push('-C', form.context.trim());
  if (form.pattern.trim()) parts.push(quoteArg(form.pattern.trim()));
  return parts.join(' | ');
}

export function readTextPayload(events: ArthasEvent[]): { type: string; content: string } | null {
  for (const event of events) {
    if (typeof event.content === 'string') return { type: event.type, content: event.content };
    if (event.type === 'cat' && typeof event.file === 'string') {
      return { type: 'cat', content: typeof event.content === 'string' ? event.content : '' };
    }
  }
  return null;
}

export function readPwd(events: ArthasEvent[]): string | null {
  for (const event of events) {
    if (event.type === 'pwd' && typeof event.workingDir === 'string') return event.workingDir;
  }
  return null;
}

export function readHistory(events: ArthasEvent[]): string[] {
  for (const event of events) {
    if (event.type === 'history' && Array.isArray(event.history)) return (event.history as unknown[]).map(String);
  }
  return [];
}

export interface HelpCommandEntry { name: string; summary: string; }

export function readHelpIndex(events: ArthasEvent[]): HelpCommandEntry[] {
  for (const event of events) {
    if (event.type === 'help' && Array.isArray(event.commands)) {
      return (event.commands as Record<string, unknown>[]).map((c) => ({ name: strValue(c.name) ?? '', summary: strValue(c.summary) ?? '' }));
    }
    if (event.type === 'history' && Array.isArray(event.history)) return [];
  }
  return [];
}

export function execErrorMessage(events: ArthasEvent[]): string {
  const status = events.find((e) => e.type === 'status');
  const code = status && typeof status.statusCode === 'number' ? status.statusCode : 0;
  if (code === 0) return '';
  let message = status && typeof status.message === 'string' ? status.message : '';
  if (!message) {
    const msg = events.find((e) => e.type === 'message' && typeof e.message === 'string' && !(e.message as string).toLowerCase().startsWith('welcome'));
    if (msg && typeof msg.message === 'string') message = msg.message;
  }
  return (message || '命令返回状态码 ' + code).replace(/\u001b\[[0-9;]*m/g, '');
}
