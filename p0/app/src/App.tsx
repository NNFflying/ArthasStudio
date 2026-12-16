import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import OverviewPage from './pages/OverviewPage';
import CatalogPage from './pages/CatalogPage';
import PlaceholderPage from './pages/PlaceholderPage';
import LivePage from './pages/LivePage';
import ConsolePage from './pages/ConsolePage';
import WatchPage from './pages/WatchPage';
import TracePage from './pages/TracePage';
import TtPage from './pages/TtPage';
import ClassesPage from './pages/ClassesPage';
import HotswapPage from './pages/HotswapPage';
import RuntimePage from './pages/RuntimePage';
import ProfilerPage from './pages/ProfilerPage';
import ConfigPage from './pages/ConfigPage';
import ClassLoaderPage from './pages/ClassLoaderPage';
import ToolboxPage from './pages/ToolboxPage';
import LinePage from './pages/LinePage';
import TasksPage from './pages/TasksPage';
import CommandDrawer from './components/CommandDrawer';
import CommandPalette from './components/CommandPalette';
import ConnectionDialog from './components/ConnectionDialog';
import JvmPickerDialog from './components/JvmPickerDialog';
import { ConnectionProvider, useConnection } from './state/ConnectionContext';
import { JvmPickerProvider, useJvmPicker } from './state/JvmPickerContext';
import { LiveProvider } from './state/LiveContext';
import { TaskProvider } from './state/TaskContext';
import { isTauriRuntime } from './lib/arthas';
import { commandByName } from './lib/matrix';
import { PAGES, type PageId } from './navigation';

type Theme = 'light' | 'dark';

const THEME_KEY = 'arthas-studio-theme';
const COLLAPSE_KEY = 'arthas-studio-sidebar-collapsed';

function initialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // localStorage can be unavailable in hardened webviews
  }
  return 'light';
}

function initialCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function AppShell() {
  const { openDialog } = useConnection();
  const { openPicker } = useJvmPicker();
  const startupPickerRef = useRef(false);
  const [page, setPage] = useState<PageId>('live');
  const [selectedCommand, setSelectedCommand] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(initialCollapsed);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage failures
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      // ignore storage failures
    }
  }, [collapsed]);

  useEffect(() => {
    if (startupPickerRef.current) return;
    startupPickerRef.current = true;
    if (isTauriRuntime()) openPicker();
  }, [openPicker]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    []
  );

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const navigate = useCallback((next: PageId) => {
    setPaletteOpen(false);
    setSelectedCommand(null);
    setPage(next);
    window.scrollTo({ top: 0 });
  }, []);

  const openCommand = useCallback((name: string) => {
    setPaletteOpen(false);
    setSelectedCommand(name);
  }, []);

  const closeDrawer = useCallback(() => setSelectedCommand(null), []);
  const selected = selectedCommand ? commandByName.get(selectedCommand) ?? null : null;
  const pageMeta = PAGES[page];
  const implemented = new Set<PageId>(['live', 'console', 'watch', 'trace', 'tt', 'line', 'tasks', 'classes', 'hotswap', 'runtime', 'profiler', 'config', 'classloader', 'toolbox', 'overview', 'catalog']);
  const isPlaceholder = !implemented.has(page);

  return (
    <div className={'app-shell' + (collapsed ? ' is-collapsed' : '')}>
      <Sidebar activePage={page} collapsed={collapsed} onNavigate={navigate} />
      <div className="app-main">
        <Topbar
          title={pageMeta.label}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((value) => !value)}
          onOpenPalette={() => setPaletteOpen(true)}
          theme={theme}
          onToggleTheme={() => setTheme((value) => (value === 'light' ? 'dark' : 'light'))}
          onNavigate={navigate}
        />
        <main className="app-content">
          {page === 'live' ? <LivePage onNavigate={navigate} /> : null}
          {page === 'overview' ? <OverviewPage onNavigate={navigate} /> : null}
          {page === 'catalog' ? <CatalogPage onSelect={openCommand} /> : null}
          {isPlaceholder ? (
            <PlaceholderPage meta={pageMeta} onNavigate={navigate} onSelectCommand={openCommand} />
          ) : null}
          <div className={'console-host' + (page === 'console' ? '' : ' is-hidden')}>
            <ConsolePage active={page === 'console'} onNavigate={navigate} onOpenConnection={openDialog} />
          </div>
          <div className={'obs-host' + (page === 'watch' ? '' : ' is-hidden')}>
            <WatchPage active={page === 'watch'} />
          </div>
          <div className={'obs-host' + (page === 'trace' ? '' : ' is-hidden')}>
            <TracePage active={page === 'trace'} />
          </div>
          {page === 'tt' ? <TtPage /> : null}
          {page === 'line' ? <LinePage /> : null}
          {page === 'classes' ? <ClassesPage /> : null}
          {page === 'hotswap' ? <HotswapPage /> : null}
          {page === 'runtime' ? <RuntimePage /> : null}
          {page === 'profiler' ? <ProfilerPage /> : null}
          {page === 'config' ? <ConfigPage /> : null}
          {page === 'classloader' ? <ClassLoaderPage /> : null}
          {page === 'toolbox' ? <ToolboxPage /> : null}
          {page === 'tasks' ? <TasksPage onNavigate={navigate} /> : null}
        </main>
      </div>

      <CommandDrawer command={selected} onClose={closeDrawer} onNotify={notify} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onSelectCommand={openCommand}
      />
      <ConnectionDialog />
      <JvmPickerDialog />

      {toast ? (
        <div className="toast" role="status">
          <CheckCircle2 size={15} />
          <span>{toast}</span>
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  return (
    <ConnectionProvider>
      <JvmPickerProvider>
        <TaskProvider>
          <LiveProvider>
            <AppShell />
          </LiveProvider>
        </TaskProvider>
      </JvmPickerProvider>
    </ConnectionProvider>
  );
}
