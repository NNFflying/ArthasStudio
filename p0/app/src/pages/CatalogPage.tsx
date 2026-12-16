import { useMemo, useState } from 'react';
import { ChevronRight, RotateCcw, Search, X } from 'lucide-react';
import { commands, GROUP_ORDER, riskClass, VERDICT_META, verdictClass, verdictLabel } from '../lib/matrix';

interface CatalogPageProps {
  onSelect: (name: string) => void;
}

export default function CatalogPage({ onSelect }: CatalogPageProps) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [verdict, setVerdict] = useState('all');

  const verdictOptions = useMemo(
    () => Object.keys(VERDICT_META).filter((v) => commands.some((c) => c.verdict === v)),
    []
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return commands.filter((c) => {
      if (group !== 'all' && c.group !== group) return false;
      if (verdict !== 'all' && c.verdict !== verdict) return false;
      if (!q) return true;
      const haystack = [c.name, c.zh, c.group, c.verdict, verdictLabel(c.verdict), ...c.nativeEventTypes];
      return haystack.some((s) => s.toLowerCase().includes(q));
    });
  }, [query, group, verdict]);

  const hasFilter = query.trim() !== '' || group !== 'all' || verdict !== 'all';
  const reset = () => {
    setQuery('');
    setGroup('all');
    setVerdict('all');
  };

  return (
    <div className="page catalog-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">COMMAND CATALOG · 54 OFFICIAL COMMANDS</div>
          <h1>
            命令目录
            <span className="h1-sub">capability-matrix.json</span>
          </h1>
          <p className="page-lead">
            合并 <code className="mono">help</code> 动态返回的 47 条命令与 7 条静态补齐的终端 / 管道级命令。
            搜索或筛选后点击任意一行，查看等效命令、原始事件类型、探针记录与 P0 实测限制。
          </p>
        </div>
      </div>

      <div className="card catalog-toolbar">
        <div className="search-field">
          <Search size={15} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索命令名、中文能力、结果类型…"
            aria-label="搜索命令"
          />
          {query ? (
            <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="清空搜索">
              <X size={12} />
            </button>
          ) : null}
        </div>

        <div className="filter-group">
          <label className="filter-label" htmlFor="filter-group">分组</label>
          <select id="filter-group" className="select" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="all">全部分组</option>
            {GROUP_ORDER.map((g) => (
              <option value={g} key={g}>{g}</option>
            ))}
          </select>
        </div>

        <div className="filter-group">
          <label className="filter-label" htmlFor="filter-verdict">P0 结论</label>
          <select id="filter-verdict" className="select" value={verdict} onChange={(e) => setVerdict(e.target.value)}>
            <option value="all">全部结论</option>
            {verdictOptions.map((v) => (
              <option value={v} key={v}>{verdictLabel(v)}</option>
            ))}
          </select>
        </div>

        <div className="toolbar-meta">
          <strong>{filtered.length}</strong> / {commands.length} 条
        </div>
      </div>

      <div className="card table-card">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <Search size={26} />
            <h3>没有匹配的命令</h3>
            <p>尝试更短的关键词，或清空分组 / 结论筛选。</p>
            <button type="button" className="btn" onClick={reset}>
              <RotateCcw size={14} />
              重置筛选
            </button>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>命令 / 能力</th>
                  <th className="col-group">分组</th>
                  <th>风险</th>
                  <th className="col-phase">阶段</th>
                  <th className="col-help">help</th>
                  <th>P0 结论</th>
                  <th className="cell-types">原生事件类型</th>
                  <th aria-label="打开详情" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr
                    key={c.name}
                    className="cmd-row"
                    tabIndex={0}
                    aria-label={'查看命令 ' + c.name + ' 的探针详情'}
                    onClick={() => onSelect(c.name)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(c.name);
                      }
                    }}
                  >
                    <td>
                      <div className="cmd-name">{c.name}</div>
                      <div className="cmd-zh">{c.zh}</div>
                    </td>
                    <td className="col-group cell-group">{c.group}</td>
                    <td><span className={riskClass(c.risk)}>{c.risk}</span></td>
                    <td className="col-phase"><span className="phase-tag">{c.phase}</span></td>
                    <td className="col-help">
                      {c.listedInHelp ? <span className="help-yes">help</span> : <span className="help-no">静态补齐</span>}
                    </td>
                    <td>
                      <span className={verdictClass(c.verdict)}><i />{verdictLabel(c.verdict)}</span>
                    </td>
                    <td className="cell-types">
                      {c.nativeEventTypes.length > 0 ? (
                        <div className="type-chips">
                          {c.nativeEventTypes.slice(0, 3).map((t) => (
                            <span className="type-chip" key={t}>{t}</span>
                          ))}
                          {c.nativeEventTypes.length > 3 ? (
                            <span className="type-chip more">+{c.nativeEventTypes.length - 3}</span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="cell-arrow"><ChevronRight size={15} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="table-foot">
        {hasFilter ? '当前为筛选结果 · ' : ''}提示：键盘 Tab 聚焦任意行，Enter 打开详情抽屉；Ctrl / Cmd + K 可在任意页面快速跳转命令。
      </p>
    </div>
  );
}
