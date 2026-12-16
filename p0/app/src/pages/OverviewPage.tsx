import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  FlaskConical,
  Layers,
  Server,
  TriangleAlert,
  Zap
} from 'lucide-react';
import { formatBytes, matrix, VERDICT_META, verdictLabel } from '../lib/matrix';
import type { PageId } from '../navigation';

interface OverviewPageProps {
  onNavigate: (page: PageId) => void;
}

const VERDICT_FILL: Record<string, string> = {
  structured: '',
  'status-only': 'v-sky',
  'terminal-control': 'v-violet',
  'tty-only': 'v-rose',
  'not-available-via-http': 'v-rose',
  'client-side-required': 'v-amber',
  'side-effect-not-observed': 'v-amber',
  'target-limited': 'v-amber',
  'needs-jvm-flags': 'v-amber',
  'error': 'v-rose'
};

export default function OverviewPage({ onNavigate }: OverviewPageProps) {
  const m = matrix;
  const env = m.environment;
  const counts = m.counts;
  const attention = counts.notAvailableViaHttp + counts.clientSideRequired + counts.targetLimitedOrBlocked;
  const verdictCounts = Object.keys(VERDICT_META)
    .map((verdict) => ({
      verdict,
      label: verdictLabel(verdict),
      count: m.commands.filter((c) => c.verdict === verdict).length
    }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);

  return (
    <div className="page overview-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">PHASE 0 · 协议探针与设计基座</div>
          <h1>
            协议基线
            <span className="h1-sub">Arthas {m.baseline.arthasVersion}</span>
          </h1>
          <p className="page-lead">
            P0 的目标不是先画功能界面，而是用真实 demo JVM 把 54 条官方命令的 HTTP 响应录成可回放的事实。
            下面每一个数字都来自 <code className="mono">artifacts/capability-matrix.json</code>，命令目录可以逐条查看等效命令、返回类型与限制。
          </p>
        </div>
        <div className="page-actions">
          <span className="env-chip">
            <Server size={13} />
            JDK 21 · Windows 11 · 本地 Attach
          </span>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('catalog')}>
            浏览 {counts.total} 条命令
            <ArrowRight size={15} />
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>官方命令</span>
            <span className="kpi-icon teal"><Layers size={14} /></span>
          </div>
          <div className="kpi-value">{counts.total}<small>条已采样</small></div>
          <div className="kpi-foot"><b>{counts.probeRecords}</b> 条探针记录 · help 列出 {counts.listedInHelp} 条 · 静态补齐 {counts.missingFromHelp} 条</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>HTTP API 动作</span>
            <span className="kpi-icon sky"><Zap size={14} /></span>
          </div>
          <div className="kpi-value">{m.apiActions.allOk ? m.apiActions.checks.filter((c) => c.ok).length : 0}<small>/ {m.apiActions.checks.length} 全通过</small></div>
          <div className="kpi-foot">含 <b>join_session</b> 新 consumer 拉取与 <b>interrupt_job</b> 中断验证</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>原生结构化事件</span>
            <span className="kpi-icon violet"><Layers size={14} /></span>
          </div>
          <div className="kpi-value">{counts.structuredCommands}<small>条命令</small></div>
          <div className="kpi-foot">直接返回 JSON 事件；其余为状态消息、客户端补齐或环境受限</div>
        </div>
        <div className="kpi-card is-attention">
          <div className="kpi-top">
            <span>需要关注</span>
            <span className="kpi-icon amber"><TriangleAlert size={14} /></span>
          </div>
          <div className="kpi-value">{attention}<small>项限制 / 待跟进</small></div>
          <div className="kpi-foot">HTTP 不可用 <b>{counts.notAvailableViaHttp}</b> · 客户端实现 <b>{counts.clientSideRequired}</b> · 环境受限 <b>{counts.targetLimitedOrBlocked}</b></div>
        </div>
      </div>

      <div className="card api-strip">
        <span className="api-strip-title"><CheckCircle2 size={15} />HTTP API 7 动作</span>
        {m.apiActions.checks.map((c) => (
          <span className="api-chip" key={c.action} title={c.ok ? '实测通过' : '失败'}>
            <CheckCircle2 size={12} />
            {c.action}
          </span>
        ))}
        <span className="api-strip-note">实测通过 · {m.baseline.probeTarget}</span>
      </div>

      <div className="overview-grid">
        <section className="card findings-card">
          <div className="card-head">
            <div>
              <h2>关键发现</h2>
              <p>来自 54 条命令的真实 HTTP 实测：哪些能做结构化界面，哪些必须在客户端补齐或按环境降级。</p>
            </div>
            <span className="count-pill">{m.findings.length} 条</span>
          </div>
          <div className="findings">
            {m.findings.map((f) => (
              <article className="finding" key={f.id}>
                <div className="finding-head">
                  <span className="finding-id">{f.id}</span>
                  <span className={'badge ' + (f.kind === 'fact' ? 'badge-info' : 'badge-warn')}>
                    {f.kind === 'fact' ? '实测事实' : '限制 / 待跟进'}
                  </span>
                </div>
                <h3>{f.title}</h3>
                <p>{f.detail}</p>
              </article>
            ))}
          </div>
        </section>

        <aside className="overview-side">
          <section className="card side-card">
            <h2>按 P0 结论分布 <span>{counts.total} 条</span></h2>
            <div className="dist-list">
              {verdictCounts.map((v) => {
                const pct = Math.round((v.count / counts.total) * 100);
                return (
                  <div className="dist-row" key={v.verdict} title={v.label + '：' + v.count + ' 条（' + pct + '%）'}>
                    <span className="dist-label">{v.label}</span>
                    <div className="dist-track">
                      <div className={'dist-fill ' + (VERDICT_FILL[v.verdict] || '')} style={{ width: Math.max(pct, 2) + '%' }} />
                    </div>
                    <span className="dist-count">{v.count}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card side-card">
            <h2>基线环境 <span>P0 快照</span></h2>
            <dl className="kv-list">
              <div className="kv-row"><dt>目标 JVM</dt><dd>JDK 21 · Windows 11</dd></div>
              <div className="kv-row"><dt>Arthas 基线</dt><dd>{m.baseline.arthasVersion} · 本地 Attach</dd></div>
              <div className="kv-row"><dt>HTTP API</dt><dd>127.0.0.1:8563 · 7/7 动作</dd></div>
              <div className="kv-row"><dt>stop 之后</dt><dd>{env.serverReachableAfterStop ? '服务仍可达' : '8563 不可达（符合预期）'}</dd></div>
              <div className="kv-row"><dt>JFR</dt><dd>recording {env.jfrRecordingId ?? '?'} · {env.jfrDumpExists ? '.jfr 已生成' : '未生成'}</dd></div>
              <div className="kv-row"><dt>heapdump</dt><dd>{formatBytes(env.heapdumpBytes)} · 探针后已清理</dd></div>
              <div className="kv-row"><dt>tee 文件</dt><dd>{env.teeFileBytes ?? '—'} 字节 · 未写入</dd></div>
              <div className="kv-row"><dt>profiler</dt><dd>{env.profilerOutputExists ? '产物已生成' : 'Windows 目标不支持'}</dd></div>
            </dl>
          </section>

          <section className="card side-card">
            <h2>P0 交付清单 <span>当前阶段</span></h2>
            <ul className="check-list">
              <li className="ok"><CheckCircle2 size={15} /><div>演示 JVM 应用与 54 命令探针脚本<small>p0/demo-app · p0/probe/run-probe.mjs</small></div></li>
              <li className="ok"><CheckCircle2 size={15} /><div>7 个 HTTP API 动作实测<small>exec / init_session / join_session / async_exec / pull_results / interrupt_job / close_session</small></div></li>
              <li className="ok"><CheckCircle2 size={15} /><div>能力矩阵与原始夹具<small>capability-matrix.json · fixtures 80 条探针记录</small></div></li>
              <li className="ok"><CheckCircle2 size={15} /><div>App Shell、设计 Token 与命令目录<small>React + Vite · 浅/深主题 · 搜索与筛选</small></div></li>
              <li className="pending"><CircleDashed size={15} /><div>Tauri 2 桌面编译验证<small>Rust/Cargo 尚未安装；src-tauri 脚手架与配置已生成</small></div></li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
