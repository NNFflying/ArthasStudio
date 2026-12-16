import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BookOpen,
  Cpu,
  Flame,
  Gauge,
  History,
  LayoutDashboard,
  LibraryBig,
  ListTodo,
  ScanLine,
  SquareTerminal,
  Waypoints,
  Zap
} from 'lucide-react';

export type PageId =
  | 'live'
  | 'console'
  | 'overview'
  | 'catalog'
  | 'watch'
  | 'trace'
  | 'tt'
  | 'line'
  | 'classes'
  | 'hotswap'
  | 'runtime'
  | 'profiler'
  | 'tasks';

export interface PlaceholderConfig {
  description: string;
  commands: string[];
}

export interface PageMeta {
  id: PageId;
  label: string;
  navLabel: string;
  en: string;
  phase?: string;
  icon: LucideIcon;
  placeholder?: PlaceholderConfig;
}

const future = (phase: string) => '该工作台在 ' + phase + ' 交付。当前版本已提供协议基线、实时监控与内嵌 Arthas 终端，不在这里伪造尚未实现的功能。';

export const PAGES: Record<PageId, PageMeta> = {
  live: {
    id: 'live', label: '实时监控', navLabel: '实时监控', en: 'dashboard · live', phase: 'P1', icon: Gauge
  },
  console: {
    id: 'console', label: 'Arthas 终端', navLabel: 'Arthas 终端', en: 'embedded terminal', phase: 'P1', icon: SquareTerminal
  },
  overview: { id: 'overview', label: '协议基线', navLabel: '协议基线', en: 'Phase 0', icon: LayoutDashboard },
  catalog: { id: 'catalog', label: '命令目录', navLabel: '命令目录', en: '54 commands', icon: LibraryBig },
  watch: { id: 'watch', label: '方法观测', navLabel: '方法观测', en: 'watch · async session', phase: 'P2', icon: Activity },
  trace: { id: 'trace', label: '链路分析', navLabel: '链路分析', en: 'trace · stack', phase: 'P2', icon: Waypoints },
  tt: { id: 'tt', label: '时空隧道', navLabel: '时空隧道', en: 'tt · record / replay', phase: 'P2', icon: History },
  line: { id: 'line', label: '源码行探针', navLabel: '源码行探针', en: 'line · list-lines', phase: 'P2', icon: ScanLine },
  classes: {
    id: 'classes', label: '类浏览器', navLabel: '类浏览器', en: 'sc · sm · jad', phase: 'P3', icon: BookOpen,
    placeholder: {
      description: future('P3') + ' 类浏览器将合并 sc 搜索、sm 方法列表、jad 反编译与快捷诊断入口。',
      commands: ['sc', 'sm', 'jad', 'dump']
    }
  },
  hotswap: {
    id: 'hotswap', label: '热更新工作台', navLabel: '热更新工作台', en: 'retransform', phase: 'P3', icon: Zap,
    placeholder: {
      description: future('P3') + ' 6 步发布向导将覆盖反编译、编辑、mc 编译、校验、retransform/redefine 与条目回滚。',
      commands: ['jad', 'mc', 'retransform', 'redefine', 'reset', 'dump']
    }
  },
  runtime: {
    id: 'runtime', label: '线程与内存', navLabel: '线程与内存', en: 'thread · memory · heapdump', phase: 'P3', icon: Cpu,
    placeholder: {
      description: future('P3') + ' 线程表、状态摘要、栈抽屉、内存池条带图与堆转储将在此呈现。',
      commands: ['thread', 'memory', 'heapdump', 'jvm', 'vmoption']
    }
  },
  profiler: {
    id: 'profiler', label: '性能分析', navLabel: '性能分析', en: 'profiler · jfr', phase: 'P4', icon: Flame,
    placeholder: {
      description: future('P4') + ' Profiler 将内置火焰图/调用树/Markdown 报告，JFR 管理记录并下载 .jfr。',
      commands: ['profiler', 'jfr']
    }
  },
  tasks: { id: 'tasks', label: '任务中心', navLabel: '任务中心', en: 'session pool · interrupt_job', phase: 'P2', icon: ListTodo }
};

export interface NavSection {
  label: string;
  items: PageId[];
}

export const NAV_SECTIONS: NavSection[] = [
  { label: '工作台', items: ['live', 'console'] },
  { label: '在线诊断', items: ['watch', 'trace', 'tt', 'line'] },
  { label: '工作区', items: ['tasks'] },
  { label: '基线与目录', items: ['overview', 'catalog'] },
  { label: '类与运行时', items: ['classes', 'hotswap', 'runtime', 'profiler'] }
];
