import { useState } from 'react';
import { Activity, Power, ShieldCheck } from 'lucide-react';
import CloseAppDialog from './CloseAppDialog';
import { NAV_SECTIONS, PAGES, type PageId } from '../navigation';
import { matrix } from '../lib/matrix';
import { baseUrlLabel } from '../lib/arthas';
import { useConnection } from '../state/ConnectionContext';
import { useJvmPicker } from '../state/JvmPickerContext';

interface SidebarProps {
  activePage: PageId;
  collapsed: boolean;
  onNavigate: (page: PageId) => void;
}

export default function Sidebar({ activePage, collapsed, onNavigate }: SidebarProps) {
  const { connection } = useConnection();
  const { openPicker } = useJvmPicker();
  const [closeOpen, setCloseOpen] = useState(false);
  const connected = connection.status === 'connected';
  const connecting = connection.status === 'connecting';
  const failed = connection.status === 'error';
  const pid = connection.info?.pid;
  const targetName = connected
    ? 'JVM · PID ' + (pid != null ? pid : '—')
    : connecting
      ? '正在连接 Arthas…'
      : failed
        ? 'Arthas 连接失败'
        : '未连接 Arthas';
  const scope = connection.scope;
  const remoteLabel =
    scope === 'ssh-tunnel' && connection.tunnel
      ? 'SSH ' + (connection.tunnel.user ? connection.tunnel.user + '@' : '') + connection.tunnel.host
      : baseUrlLabel(connection.baseUrl);
  const metaLine1 = connected
    ? 'Arthas ' + (connection.info?.arthasVersion ?? '—') + ' · ' + remoteLabel
    : connecting
      ? scope === 'ssh-tunnel'
        ? 'SSH 隧道连接中…'
        : baseUrlLabel(connection.baseUrl)
      : failed
        ? remoteLabel
        : '点击选择运行中的 JVM';
  const metaLine2 = connected
    ? scope === 'ssh-tunnel'
      ? 'SSH 隧道 → 127.0.0.1:' + (connection.tunnel?.localPort ?? '—')
      : scope === 'remote'
        ? '远程 HTTP API · 点击可切换目标'
        : '点击可切换其他 Java 进程'
    : connecting
      ? scope === 'ssh-tunnel'
        ? '正在建立 SSH 隧道…'
        : 'HTTP API 校验中…'
      : failed
        ? '点击重试或切换 JVM'
        : '或手动填写 Arthas 地址';
  const dotClass = connected ? 'status-dot' : connecting || failed ? 'status-dot amber' : 'status-dot gray';

  return (
    <aside className="sidebar" aria-label="主导航">
      <div className="sidebar-head">
        <div className="brand-mark">
          <Activity size={16} strokeWidth={2.2} />
        </div>
        <div className="brand-text">
          <strong>Arthas Studio</strong>
          <span>诊断工作台 · P1</span>
        </div>
      </div>

      <button
        type="button"
        className="target-card"
        onClick={openPicker}
        title={targetName + ' · ' + baseUrlLabel(connection.baseUrl) + ' · 点击选择或切换运行中的 Java 进程'}
        aria-label="选择运行中的 Java 进程"
      >
        <div className="target-top">
          <span className="target-name">{targetName}</span>
          <span className={dotClass} />
        </div>
        <div className="target-meta">
          {metaLine1}
          <br />
          {metaLine2}
        </div>
      </button>

      <nav className="nav">
        {NAV_SECTIONS.map((section) => (
          <div className="nav-section" key={section.label}>
            <div className="nav-label">{section.label}</div>
            {section.items.map((id) => {
              const meta = PAGES[id];
              const Icon = meta.icon;
              const active = activePage === id;
              const badge = id === 'live'
                ? (connected ? 'LIVE' : 'P1')
                : id === 'overview'
                  ? 'P0'
                  : meta.phase;
              return (
                <button
                  key={id}
                  type="button"
                  className={'nav-item' + (active ? ' is-active' : '')}
                  title={collapsed ? meta.label + (meta.phase ? ' · ' + meta.phase : '') : undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onNavigate(id)}
                >
                  <Icon size={15} strokeWidth={1.9} />
                  <span className="nav-text">{meta.navLabel}</span>
                  {badge ? <span className={'nav-badge' + (id === 'live' && connected ? ' is-live' : '')}>{badge}</span> : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <div className="side-status" title={collapsed ? 'P0 数据基线就绪' : undefined}>
          <ShieldCheck size={15} />
          <div>
            <b>P0 数据基线就绪</b>
            <span>{matrix.counts.total} 命令 · {matrix.counts.probeRecords} 探针</span>
          </div>
        </div>
        <button
          type="button"
          className="close-app-btn"
          onClick={() => setCloseOpen(true)}
          title="断开 Arthas、停止 Arthas 并关闭软件"
          aria-label="关闭程序"
        >
          <Power size={14} />
          <span>关闭程序</span>
        </button>
      </div>
      <CloseAppDialog open={closeOpen} onClose={() => setCloseOpen(false)} />
    </aside>
  );
}
