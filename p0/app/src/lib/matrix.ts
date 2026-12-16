import type { CapabilityMatrix, CommandInfo } from '../types';
import matrixJson from '../data/capability-matrix.json';

export const matrix = matrixJson as unknown as CapabilityMatrix;
export const commands: CommandInfo[] = matrix.commands;
export const commandByName: Map<string, CommandInfo> = new Map(commands.map((c) => [c.name, c]));

export interface VerdictMeta {
  label: string;
  short: string;
}

export const VERDICT_META: Record<string, VerdictMeta> = {
  structured: { label: '结构化事件', short: '结构化' },
  'status-only': { label: '仅状态 / 消息', short: '状态' },
  'terminal-control': { label: '连接控制', short: '控制' },
  'tty-only': { label: '仅 TTY', short: 'TTY' },
  'client-side-required': { label: '客户端实现', short: '客户端' },
  'side-effect-not-observed': { label: '副作用未生效', short: '客户端' },
  'not-available-via-http': { label: 'HTTP 不可用', short: '不可用' },
  'target-limited': { label: '目标环境受限', short: '受限' },
  'needs-jvm-flags': { label: '需 JVM 参数 / 待复测', short: '待复测' },
  'error': { label: '错误', short: '错误' }
};

export const VERDICT_ORDER = Object.keys(VERDICT_META);

export function verdictLabel(verdict: string): string {
  return VERDICT_META[verdict]?.label ?? verdict;
}

export function verdictClass(verdict: string): string {
  return 'verdict verdict-' + verdict;
}

export function riskClass(risk: string): string {
  switch (risk) {
    case '只读': return 'badge badge-read';
    case '观测': return 'badge badge-observe';
    case '变更': return 'badge badge-change';
    case '高危': return 'badge badge-dangerous';
    default: return 'badge badge-session';
  }
}

export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'ok': return '成功';
    case 'stopped-after-capture': return '捕获后停止';
    case 'command-error': return '命令错误';
    case 'transport-error': return '传输中断';
    case 'skipped': return '跳过';
    case 'not-run': return '未执行';
    case 'error': return '错误';
    default: return outcome;
  }
}

export function outcomeBadgeClass(outcome: string): string {
  switch (outcome) {
    case 'ok': return 'badge badge-success';
    case 'stopped-after-capture': return 'badge badge-info';
    case 'transport-error': return 'badge badge-violet';
    case 'command-error':
    case 'error': return 'badge badge-danger';
    default: return 'badge badge-neutral';
  }
}

export function formatMs(ms?: number | null): string {
  if (ms == null) return '—';
  if (ms < 1000) return Math.round(ms) + ' ms';
  return (ms / 1000).toFixed(2) + ' s';
}

export function formatBytes(bytes?: number | null): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

export const GROUP_ORDER: string[] = (() => {
  const seen: string[] = [];
  for (const c of commands) {
    if (!seen.includes(c.group)) seen.push(c.group);
  }
  return seen;
})();
