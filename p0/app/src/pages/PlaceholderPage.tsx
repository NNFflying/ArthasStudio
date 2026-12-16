import { ArrowRight, Info, Terminal } from 'lucide-react';
import { commandByName, riskClass, verdictClass, verdictLabel } from '../lib/matrix';
import type { PageId, PageMeta } from '../navigation';

interface PlaceholderPageProps {
  meta: PageMeta;
  onNavigate: (page: PageId) => void;
  onSelectCommand: (name: string) => void;
}

export default function PlaceholderPage({ meta, onNavigate, onSelectCommand }: PlaceholderPageProps) {
  const Icon = meta.icon;
  const config = meta.placeholder;
  const names = config ? config.commands : [];
  const cmds = names.map((n) => commandByName.get(n)).filter((c): c is NonNullable<typeof c> => Boolean(c));

  return (
    <div className="page placeholder-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">PHASE {meta.phase} · 工作台占位</div>
          <h1>
            {meta.label}
            <span className="h1-sub">{meta.en}</span>
          </h1>
          <p className="page-lead">{config ? config.description : '该页面尚未实现。'}</p>
        </div>
        <div className="page-actions">
          <span className="phase-big">{meta.phase}</span>
          <button type="button" className="btn" onClick={() => onNavigate('catalog')}>
            打开命令目录
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      <div className="placeholder-grid">
        <section className="card placeholder-card">
          <div className="placeholder-icon"><Icon size={22} /></div>
          <h2>{meta.label}工作台将在 {meta.phase} 交付</h2>
          <p>
            该工作台尚未实现。当前版本已交付协议基线、实时监控与内嵌 Arthas 终端，不在这里伪造图表或输入表单。
            下面这些命令的探针数据已经入库，点击即可查看等效命令、返回事件类型与本次实测的限制。
          </p>
          <div className="placeholder-label">相关命令 · 点击查看 P0 探针详情</div>
          <div className="placeholder-commands">
            {cmds.map((c) => (
              <button type="button" className="cmd-chip" key={c.name} onClick={() => onSelectCommand(c.name)}>
                <Terminal size={14} />
                <span className="mono">{c.name}</span>
                <span>{c.zh}</span>
                <span className={verdictClass(c.verdict)}><i />{verdictLabel(c.verdict)}</span>
              </button>
            ))}
          </div>
        </section>

        <aside className="placeholder-side">
          {cmds.map((c) => (
            <div className="card fact-card" key={c.name}>
              <h3>
                <span className="mono">{c.name}</span>
                <span className={riskClass(c.risk)}>{c.risk}</span>
                <span>{c.listedInHelp ? 'help 已列出' : 'help 未列出 · 静态补齐'}</span>
              </h3>
              <ul>
                {c.notes.length > 0
                  ? c.notes.slice(0, 2).map((note, i) => <li key={i}>{note}</li>)
                  : <li>{c.help ? c.help.summary : '暂无补充说明。'}</li>}
              </ul>
              <div className="fact-types">
                <span>原生事件类型</span>
                {c.nativeEventTypes.length > 0
                  ? c.nativeEventTypes.map((t) => <span className="type-chip" key={t}>{t}</span>)
                  : <span className="type-chip more">无内容事件</span>}
              </div>
            </div>
          ))}
          <div className="phase-note">
            <Info size={14} />
            <span>这些结论来自 P0 实跑（Arthas 4.3.6 / JDK 21 / Windows 11）；其他平台或版本的差异会在 P1–P4 按阶段复测并更新矩阵。</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
