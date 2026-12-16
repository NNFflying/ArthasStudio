import { ExternalLink, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from 'lucide-react';
import { useConnection } from '../state/ConnectionContext';

interface TopbarProps {
  title: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenPalette: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export default function Topbar({ title, collapsed, onToggleCollapse, onOpenPalette, theme, onToggleTheme }: TopbarProps) {
  const { connection, openDialog } = useConnection();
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
  const pillTitle = connected
    ? '已连接 ' + connection.baseUrl + (connection.info?.pid != null ? ' · PID ' + connection.info.pid : '') + ' · 点击打开连接设置'
    : failed
      ? (connection.error ?? 'Arthas 连接失败') + ' · 点击重试'
      : '点击设置 Arthas HTTP API 地址';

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
        <a
          className="icon-btn"
          href="https://arthas.aliyun.com/doc/"
          target="_blank"
          rel="noreferrer"
          aria-label="打开 Arthas 官方文档"
          title="打开 Arthas 官方文档"
        >
          <ExternalLink size={16} />
        </a>
      </div>
    </header>
  );
}
