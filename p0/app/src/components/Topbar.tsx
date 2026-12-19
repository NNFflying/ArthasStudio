import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ExternalLink, ListTodo, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from 'lucide-react';
import { baseUrlLabel } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';
import { useTasks } from '../state/TaskContext';
import type { PageId } from '../navigation';

const GITHUB_REPOSITORY_URL = 'https://github.com/NNFflying/ArthasStudio';

interface TopbarProps {
  title: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenPalette: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (page: PageId) => void;
}

export default function Topbar({ title, collapsed, onToggleCollapse, onOpenPalette, theme, onToggleTheme, onNavigate }: TopbarProps) {
  const { connection, openDialog } = useConnection();
  const { activeTasks } = useTasks();
  const runningCount = activeTasks.filter((task) => task.status === 'starting' || task.status === 'running').length;
  const connected = connection.status === 'connected';
  const connecting = connection.status === 'connecting';
  const failed = connection.status === 'error';
  const pillClass = connected ? 'is-online' : connecting ? 'is-connecting' : failed ? 'is-error' : 'is-offline';
  const pillText = connected
    ? '已连接 · Arthas ' + (connection.info?.arthasVersion ?? '')
    : connecting
      ? '连接中…'
      : failed
        ? '连接失败'
        : '连接 Arthas';
  const tunnelHint =
    connection.scope === 'ssh-tunnel' && connection.tunnel
      ? '（SSH 隧道 → ' + (connection.tunnel.user ? connection.tunnel.user + '@' : '') + connection.tunnel.host + '）'
      : '';
  const pillTitle = connected
    ? '已连接 ' + baseUrlLabel(connection.baseUrl) + tunnelHint + (connection.info?.pid != null ? ' · PID ' + connection.info.pid : '') + ' · 点击打开连接设置'
    : failed
      ? (connection.error ?? 'Arthas 连接失败') + ' · 点击重试'
      : '点击设置 Arthas HTTP API 地址（本机 / 远程服务器）';
  const openRepository = async () => {
    if (!isTauri()) {
      window.open(GITHUB_REPOSITORY_URL, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      await openUrl(GITHUB_REPOSITORY_URL);
    } catch (error) {
      console.error('无法打开 Arthas Studio GitHub 仓库', error);
    }
  };

  return (
    <header className="topbar">
      <button
        type="button"
        className="icon-btn"
        onClick={onToggleCollapse}
        aria-label={collapsed ? '展开侧栏' : '折叠侧栏'}
        title={collapsed ? '展开侧栏' : '折叠侧栏'}
      >
        {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
      </button>

      <div className="topbar-crumb" aria-label="当前位置">
        <span className="crumb-brand">Arthas Studio</span>
        <span className="crumb-sep">/</span>
        <strong>{title}</strong>
      </div>

      <button type="button" className="search-trigger" onClick={onOpenPalette} aria-label="打开命令面板">
        <Search size={15} />
        <span>搜索命令、页面…</span>
        <kbd>Ctrl K</kbd>
      </button>

      <div className="topbar-actions">
        <button
          type="button"
          className={'topbar-tasks' + (runningCount > 0 ? ' is-active' : '')}
          onClick={() => onNavigate('tasks')}
          title={runningCount > 0 ? '活动任务 ' + runningCount + ' 个 · 点击打开任务中心' : '任务中心'}
          aria-label="打开任务中心"
        >
          <ListTodo size={14} />
          <span>任务</span>
          {runningCount > 0 ? <b className="mono">{runningCount}</b> : null}
        </button>
        <button
          type="button"
          className={'baseline-pill conn-pill ' + pillClass}
          onClick={openDialog}
          title={pillTitle}
          aria-label="打开 Arthas 连接设置"
        >
          <span className="status-dot" />
          {pillText}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'light' ? '切换到深色主题' : '切换到浅色主题'}
          title={theme === 'light' ? '切换到深色主题' : '切换到浅色主题'}
        >
          {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void openRepository()}
          aria-label="打开 Arthas Studio GitHub 仓库"
          title="打开 Arthas Studio GitHub 仓库"
        >
          <ExternalLink size={16} />
        </button>
      </div>
    </header>
  );
}
