import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Terminal } from 'lucide-react';
import { commands, verdictLabel } from '../lib/matrix';
import { NAV_SECTIONS, PAGES, type PageId } from '../navigation';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
  onSelectCommand: (name: string) => void;
}

interface Entry {
  key: string;
  kind: 'page' | 'command';
  id: string;
  group: string;
  title: string;
  subtitle: string;
}

export default function CommandPalette({ open, onClose, onNavigate, onSelectCommand }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [active]);

  const entries = useMemo<Entry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: Entry[] = [];
    for (const section of NAV_SECTIONS) {
      for (const id of section.items) {
        const meta = PAGES[id];
        const hay = [meta.label, meta.navLabel, meta.en, section.label].join(' ').toLowerCase();
        if (q && !hay.includes(q)) continue;
        list.push({
          key: 'page:' + id,
          kind: 'page',
          id,
          group: '页面',
          title: meta.label,
          subtitle: section.label + ' · ' + meta.en + (meta.phase ? ' · ' + meta.phase : '')
        });
      }
    }
    for (const c of commands) {
      const hay = [c.name, c.zh, c.group, c.verdict, verdictLabel(c.verdict)].join(' ').toLowerCase();
      if (q && !hay.includes(q)) continue;
      list.push({
        key: 'cmd:' + c.name,
        kind: 'command',
        id: c.name,
        group: '命令',
        title: c.name,
        subtitle: c.zh + ' · ' + c.group + ' · ' + verdictLabel(c.verdict)
      });
    }
    return list;
  }, [query]);

  if (!open) return null;

  const activate = (entry: Entry | undefined) => {
    if (!entry) return;
    if (entry.kind === 'page') onNavigate(entry.id as PageId);
    else onSelectCommand(entry.id);
  };

  return (
    <div className="overlay palette-overlay" onMouseDown={onClose} role="presentation">
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((i) => Math.min(i + 1, entries.length - 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            activate(entries[active]);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <div className="palette-input">
          <Search size={17} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索命令、页面…"
            aria-label="搜索命令或页面"
            autoFocus
          />
          <kbd>Esc</kbd>
        </div>

        <div className="palette-results">
          {entries.length === 0 ? (
            <div className="palette-empty">没有匹配「{query}」的页面或命令。</div>
          ) : (
            entries.map((entry, index) => {
              const isActive = index === active;
              const showGroup = index === 0 || entries[index - 1].group !== entry.group;
              let content;
              if (entry.kind === 'page') {
                const Icon = PAGES[entry.id as PageId].icon;
                content = <Icon size={15} strokeWidth={1.9} />;
              } else {
                content = <Terminal size={15} strokeWidth={1.9} />;
              }
              return (
                <div key={entry.key}>
                  {showGroup ? <div className="palette-group-label">{entry.group}</div> : null}
                  <button
                    type="button"
                    ref={isActive ? activeRef : undefined}
                    className={'palette-item' + (isActive ? ' is-active' : '')}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => activate(entry)}
                  >
                    {content}
                    <span className="palette-item-main">
                      <strong className={entry.kind === 'command' ? 'mono' : undefined}>{entry.title}</strong>
                      <small>{entry.subtitle}</small>
                    </span>
                    <span className="palette-item-kind">{entry.kind === 'page' ? '页面' : '命令'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Esc</kbd> 关闭</span>
          <span style={{ marginLeft: 'auto' }}>{entries.length} 项</span>
        </div>
      </div>
    </div>
  );
}
