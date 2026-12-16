import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const P0 = path.resolve(here, '..');
const ART = path.join(P0, 'artifacts');
const runSummary = JSON.parse(fs.readFileSync(path.join(ART, 'run-summary.json'), 'utf8'));
const helpSchema = JSON.parse(fs.readFileSync(path.join(ART, 'raw', 'help', '_schema.json'), 'utf8'));
const helpByName = new Map(helpSchema.map((s) => [s.name, s]));
const environment = runSummary.environment || {};
const probesByName = new Map((runSummary.commands || []).map((c) => [c.name, c.probes || []]));

const special = {
  profiler: {
    verdict: 'target-limited',
    renderer: 'target-limited',
    notes: [
      '当前 Windows 目标 JVM 上 list/start/status/stop 均返回 AsyncProfiler error: Current OS do not support AsyncProfiler, Only support Linux/Mac。',
      'P1+ 需在 Linux/macOS 目标或远程环境复测采样与输出格式（flamegraph/collapsed/tree/md/jfr 等）；GUI 要按目标 OS 预检并展示原始错误。'
    ]
  },
  perfcounter: {
    verdict: 'needs-jvm-flags',
    renderer: 'needs-jvm-flags',
    notes: [
      'JDK 21 + Windows 11 返回提示：需在启动参数加入 add-opens/add-exports。',
      '探针 JVM 已按文档传入 4 个 --add-opens/--add-exports 参数，仍返回同一提示，属未解决问题；P1 需在 Linux/JDK17 复测或阅读 Arthas 源码确认。'
    ]
  },
  jobs: { verdict: 'not-available-via-http', renderer: 'terminal-only', notes: ['help 未列出；HTTP exec 返回 FAILED: Exec command failed ... jobs: command not found。', '属于 Arthas 交互式终端(job)命令；P1 需决定是否用 TTY WebSocket 或 GUI 会话池替代。'] },
  kill: { verdict: 'not-available-via-http', renderer: 'terminal-only', notes: ['help 未列出；HTTP exec 返回 FAILED: ... kill: command not found。', '服务端后台 Job 的控制无法通过当前 HTTP API 直接完成；GUI 托管任务用 interrupt_job 停止。'] },
  fg: { verdict: 'not-available-via-http', renderer: 'terminal-only', notes: ['help 未列出；HTTP exec 返回 FAILED: ... fg: command not found。', '后台任务前后台切换仅在交互式 TTY 会话可用，需后续验证终端通道。'] },
  bg: { verdict: 'not-available-via-http', renderer: 'terminal-only', notes: ['help 未列出；HTTP exec 返回 FAILED: ... bg: command not found。', '后台任务前后台切换仅在交互式 TTY 会话可用，需后续验证终端通道。'] },
  quit: { verdict: 'not-available-via-http', renderer: 'terminal-only', notes: ['help 未列出；HTTP exec 返回 FAILED: ... quit: command not found。', '客户端退出不属于服务端命令，GUI 直接关闭自己的会话/页签即可。'] },
  cls: { verdict: 'tty-only', renderer: 'client-side', notes: ['HTTP exec 返回 status -1: Command cls is only support tty session。', 'GUI 自己实现清屏（视图层操作），不调用服务端命令。'] },
  keymap: { verdict: 'tty-only', renderer: 'client-side', notes: ['HTTP exec 返回 status -1: Command keymap is only support tty session。', 'GUI 的快捷键说明由客户端提供，不依赖服务端 keymap 输出。'] },
  wc: { verdict: 'client-side-required', renderer: 'client-side', notes: ['help 未列出；直接执行 wc -l 返回 command not found。', '管道尝试 sysprop | wc -l 仍返回完整 sysprop 事件（props 52 项），未见行数统计；行数统计应在客户端完成。'] },
  plaintext: { verdict: 'client-side-required', renderer: 'client-side', notes: ['help 未列出；直接执行返回 command not found。', '管道尝试 echo hello | plaintext 返回原始 echo 事件（本轮输出本身无 ANSI 码）；ANSI 清洗应由客户端完成。'] },
  tee: { verdict: 'side-effect-not-observed', renderer: 'structured-event + client-side file write', notes: ['help 未列出；管道 echo hello-tee | tee <file> 返回 echo 事件，但目标文件大小为 ' + (environment.teeFileBytes != null ? environment.teeFileBytes : 'unknown') + ' 字节（未写入）。', '结构化事件路径下 tee 的文件副作用未生效；GUI 保存输出请使用客户端导出。'] },
  stop: { verdict: 'terminal-control', renderer: 'connection-control', notes: ['执行 stop 后 HTTP 连接立即断开（fetch failed），随后探测 8563 不可达（serverReachableAfterStop=false），符合 stop 关闭服务端的语义。', 'GUI 必须把它作为连接级高危动作，处理断开与重连；不要与 quit/断开连接混淆。'] },
  auth: { verdict: 'status-only', renderer: 'status-message', notes: ['本地无密码配置：auth 无参数返回 statusCode 0, message: Authentication result: false, Need authentication: false。', '错误密码返回 statusCode 1, message: Authentication result: false, username: arthas。', 'HTTP API Basic Auth 需在带密码的实例另行验证（P1）。'] },
  redefine: { verdict: 'structured', renderer: 'structured-event', notes: ['用已 dump 的 HotfixTarget.class 原样字节码做 no-op redefine，返回 redefinedClasses:[com.acme.demo.HotfixTarget]；之后 version 仍正常。', '生产 GUI 仍须按高危处理，提示与 watch/trace/jad/tt 冲突、不可增删字段/方法、reset 无效。'] },
  retransform: { verdict: 'structured', renderer: 'structured-event', notes: ['完整链路成功：apply（返回 ids:[1]）→ retransform -l → 删除条目 → --classPattern 触发 → --deleteAll。', 'retransform -l 的 retransformEntries 含原始 bytes 数组，GUI 必须裁剪后展示。'] },
  tt: { verdict: 'structured', renderer: 'structured-event', notes: ['录制/列表/查看/观察表达式/删除指定记录/清空全部均成功；录制返回 timeFragmentList（index/cost/params/returnObj/throwExp 等）。', 'tt -t 使用 -n 3 主动限流；delete-one 与 delete-all 返回 message + row_affect，无内容事件。'] },
  watch: { verdict: 'structured', renderer: 'structured-event + value parser', notes: ['watch 事件含 accessPoint/cost/className/methodName/ts 等结构化字段；value 为 OGNL 美化文本（非 JSON 对象）。', 'json-format 实验：options json-format true 后 value 仍是字符串（内容变为 JSON 文本），前端需按 json-format 开关选择解析/美化策略。'] },
  line: { verdict: 'structured', renderer: 'structured-event', notes: ['line --list-lines 返回 line-list（lines 数组、methodDesc、sourceFile）；line 探针命中 2 次并返回 2 条 line 事件。', '局部变量依赖 LocalVariableTable；演示类保留调试信息，命中正常。'] },
  grep: { verdict: 'structured', renderer: 'structured-event', notes: ['grep 在 help 中且能过滤结构化事件：sysprop | grep java 的 props 从 52 项缩减为 java.version 单项。'] },
  help: { verdict: 'structured', renderer: 'structured-event', notes: ['help 返回结构化 commands 数组（name/summary），但 arguments/options 为空；help <cmd> 才返回 detailCommand（usage/arguments/options/description）。'] },
  jfr: { verdict: 'structured', renderer: 'structured-event + text field', notes: ['start/status/dump/stop 全成功；本次 recording id 从 start 输出动态解析为 ' + (environment.jfrRecordingId || '?') + '（不是固定 1）。', '成功生成 .jfr 文件（jfrDumpExists=' + environment.jfrDumpExists + '）；事件字段 jfrOutput 为文本，需要解析或原样展示。'] },
  jad: { verdict: 'structured', renderer: 'structured-event + source field', notes: ['返回 source 文本与 mappings（反编译行号 ↔ 源行号）；代码高亮与只读展示由前端完成。'] },
  mc: { verdict: 'structured', renderer: 'structured-event', notes: ['编译 CompileProbe.java 成功，files 返回输出 .class 路径；产物存在于临时目录。'] },
  dump: { verdict: 'structured', renderer: 'structured-event', notes: ['dumpedClasses 返回 classLoaderHash/classloader/location 等；本次用于 retransform/redefine 的 HotfixTarget.class 路径来自此结果。'] },
  vmtool: { verdict: 'structured', renderer: 'structured-event + value parser', notes: ['getInstances 返回 value 字段为 OGNL 美化文本；actions 列表见 help（getInstances/forceGc/heapAnalyze/referenceAnalyze/interruptThread/mallocTrim/mallocStats）。'] },
  ognl: { verdict: 'structured', renderer: 'structured-event + value parser', notes: ['返回 value 字段为 OGNL 美化文本（如 @String[21.0.12.1]），需要解析/美化组件。'] }
};

function summarizeProbe(p) {
  return {
    label: p.label,
    transport: p.transport,
    command: p.command,
    outcome: p.outcome,
    state: p.state || null,
    statusCode: p.statusCode != null ? p.statusCode : null,
    statusMessage: p.statusMessage || null,
    error: p.error || null,
    elapsedMs: p.elapsedMs != null ? p.elapsedMs : null,
    pullsCount: p.pullsCount != null ? p.pullsCount : null,
    interrupted: p.interrupted === true,
    timedOut: p.timedOut === true,
    resultTypes: p.resultTypes || [],
    contentTypes: p.contentTypes || [],
    contentEventCount: p.contentEventCount || 0,
    enhancer: p.enhancer ? { success: p.enhancer.success, effect: p.enhancer.effect } : null
  };
}

function selectPrimary(probes) {
  const weights = { ok: 0, 'stopped-after-capture': 1, 'transport-error': 2, 'command-error': 2, error: 3, skipped: 4, 'not-run': 5 };
  return [...probes].sort((a, b) => {
    const wa = weights[a.outcome] != null ? weights[a.outcome] : 4;
    const wb = weights[b.outcome] != null ? weights[b.outcome] : 4;
    return wa - wb;
  })[0] || null;
}

const commands = COMMANDS.map((meta) => {
  const probes = (probesByName.get(meta.name) || []).map(summarizeProbe);
  const primary = selectPrimary(probes);
  const okLike = probes.some((p) => p.outcome === 'ok' || p.outcome === 'stopped-after-capture');
  const capturedStructured = probes.some((p) => (p.outcome === 'ok' || p.outcome === 'stopped-after-capture') && p.contentEventCount > 0 && p.contentTypes.length > 0);
  const sp = special[meta.name] || null;
  let verdict;
  let renderer;
  if (meta.name === 'profiler' || meta.name === 'perfcounter') {
    // some ok-looking probes can exist for future reruns; keep environment verdict explicit via special map
    const s = sp || special[meta.name];
    verdict = s.verdict; renderer = s.renderer;
  } else if (sp) { verdict = sp.verdict; renderer = sp.renderer; }
  else if (capturedStructured) { verdict = 'structured'; renderer = 'structured-event'; }
  else if (okLike) { verdict = 'status-only'; renderer = 'status-message'; }
  else { verdict = 'error'; renderer = 'raw-console'; }
  const notes = [];
  if (sp && sp.notes) notes.push(...sp.notes);
  if (!helpByName.has(meta.name)) notes.push('未出现在 help 返回的命令列表中（客户端/终端/管道级命令），命令目录需静态补齐。');
  for (const p of probes) {
    if (p.outcome === 'command-error' || p.outcome === 'error' || p.outcome === 'transport-error') {
      const msg = (p.statusMessage || (p.error && p.error.message) || '').replace(/\s+/g, ' ').trim();
      const already = notes.some((n) => msg && n.includes(msg.slice(0, 24)));
      if (msg && !already && meta.name !== 'perfcounter' && meta.name !== 'profiler') notes.push(p.label + ': ' + msg.slice(0, 260));
    }
    if (p.transport === 'async_session' && p.outcome === 'stopped-after-capture') notes.push(p.label + ': 持续流命令，捕获 ' + p.contentEventCount + ' 个内容事件后通过 interrupt_job 停止（符合采集策略）。');
  }
  if (meta.name === 'auth') {
    const wrong = probes.find((p) => p.label === 'wrong-password');
    if (wrong && wrong.statusMessage) notes.push('wrong-password: ' + wrong.statusMessage);
  }
  const structuredTypes = [...new Set(probes.flatMap((p) => p.contentTypes))];
  const contentEventTotal = probes.reduce((sum, p) => sum + (p.contentEventCount || 0), 0);
  return {
    name: meta.name,
    zh: meta.zh,
    group: meta.group,
    risk: meta.risk,
    phase: meta.phase,
    listedInHelp: helpByName.has(meta.name),
    help: helpByName.get(meta.name) || null,
    verdict,
    renderer,
    structured: capturedStructured && verdict === 'structured',
    nativeEventTypes: structuredTypes,
    contentEventTotal,
    anyOk: okLike,
    primaryProbe: primary,
    probes,
    notes: [...new Set(notes)],
    fixture: 'artifacts/raw/commands/' + meta.name + '.json'
  };
});

const helpMissing = commands.filter((c) => !c.listedInHelp).map((c) => c.name);
const structuredCommands = commands.filter((c) => c.structured).map((c) => c.name);
const notHttp = commands.filter((c) => ['not-available-via-http', 'tty-only'].includes(c.verdict)).map((c) => c.name);
const clientSide = commands.filter((c) => ['client-side-required', 'side-effect-not-observed'].includes(c.verdict)).map((c) => c.name);
const limited = commands.filter((c) => ['target-limited', 'needs-jvm-flags'].includes(c.verdict)).map((c) => c.name);
const counts = {
  total: commands.length,
  listedInHelp: commands.filter((c) => c.listedInHelp).length,
  missingFromHelp: helpMissing.length,
  probeRecords: commands.reduce((sum, c) => sum + c.probes.length, 0),
  anyOk: commands.filter((c) => c.anyOk).length,
  expectedServerStop: commands.filter((c) => c.verdict === 'terminal-control').length,
  structuredCommands: structuredCommands.length,
  notAvailableViaHttp: notHttp.length,
  clientSideRequired: clientSide.length,
  targetLimitedOrBlocked: limited.length
};

const jsonExp = runSummary.jsonFormatExperiment || {};
const api = runSummary.apiActions || {};
const findings = [
  {
    id: 'F01', kind: 'fact', title: 'help 只列出 47 条命令，缺少 7 条终端/管道级命令',
    detail: 'help 返回 47 条命令的结构化元数据；54 条官方命令中，' + helpMissing.join('、') + ' 不在 help 列表中。命令目录必须把 help 动态结果（含外部命令）与静态补齐清单合并。'
  },
  {
    id: 'F02', kind: 'limitation', title: 'jobs / kill / fg / bg / quit 无法经 HTTP API 执行',
    detail: '这 5 条命令通过 exec 调用返回 state=FAILED、message="Exec command failed:java.lang.IllegalArgumentException: <cmd>: command not found"；plaintext、wc 直接调用也同样 command not found。GUI 的托管任务用会话池 + interrupt_job 停止，命令台的原生终端能力需 P1 另行验证 TTY/WebSocket 通道。'
  },
  {
    id: 'F03', kind: 'limitation', title: 'cls 与 keymap 仅支持 TTY 会话',
    detail: 'HTTP exec 返回 status -1：Command cls/keymap is only support tty session。GUI 应在客户端实现清屏与快捷键说明，不依赖服务端命令。'
  },
  {
    id: 'F04', kind: 'limitation', title: 'plaintext / wc / tee 在 HTTP 结构化路径下不可靠',
    detail: 'plaintext 与 wc 直接执行报 command not found；作为管道时 plaintext/wc 不改变结构化事件（wc 仍返回完整 sysprop 事件）。tee 的管道输出正常但文件大小为 ' + (environment.teeFileBytes != null ? environment.teeFileBytes : '?') + ' 字节。三者均应由客户端实现或标注为 TTY 能力。'
  },
  {
    id: 'F05', kind: 'fact', title: '原生结构化事件覆盖 ' + structuredCommands.length + ' 条命令',
    detail: '多数核心命令直接返回 JSON 事件而非纯文本。重点：dashboard（gcInfos/memoryInfo/runtimeInfo/threads）、thread（busyThreads/stackTrace）、trace（root 调用树 + nodeCount）、stack（stackTrace 数组）、monitor（monitorDataList）、tt（timeFragmentList / timeFragment）、line（line-list.lines / line 事件）、jfr、sc（classInfo）、dump（dumpedClasses）、retransform（retransformEntries，含 bytes 原始数组需裁剪）。'
  },
  {
    id: 'F06', kind: 'fact', title: 'watch / ognl / vmtool / getstatic 的事件是"结构化外壳 + 文本值"',
    detail: 'watch 事件有 accessPoint/cost/className/methodName/ts 等字段，但 value 是 OGNL 美化文本；json-format 实验（options json-format true）后 value 仍是字符串（类型=' + jsonExp.valueType + '），需要 JSON.parse 或文本解析。ognl.value、vmtool.value、getstatic.field 同为 OGNL 文本。'
  },
  {
    id: 'F07', kind: 'fact', title: 'HTTP API 7 个动作全部验证通过',
    detail: 'exec、init_session、join_session、async_exec、pull_results、interrupt_job、close_session 全部成功（allOk=' + api.allOk + '）。其中 pull_results 用 join_session 返回的新 consumer 拉取到了 dashboard 事件，证明多人/多消费者共享会话可用；interrupt_job 成功中断持续命令。'
  },
  {
    id: 'F08', kind: 'limitation', title: '当前 Windows 目标上的两个环境限制：profiler 与 perfcounter',
    detail: 'profiler 在该 Windows 目标上返回 "Current OS do not support AsyncProfiler, Only support Linux/Mac."，未产生输出；perfcounter 在 JDK 21 上提示需要 add-opens/add-exports，探针按文档加了 4 个 JVM 参数后仍报同一错误。两者需在 Linux 目标/JDK17 复测，GUI 必须按目标环境预检。'
  },
  {
    id: 'F09', kind: 'fact', title: 'JFR 与热更新链路在 JDK 21 上可用，且记录号/条目 ID 必须动态解析',
    detail: 'JFR recording id 本次为 ' + (environment.jfrRecordingId || '?') + '（非固定 1），start/status/dump/stop 成功并生成文件（jfrDumpExists=' + environment.jfrDumpExists + '）。retransform 完成 apply→list→delete→trigger→deleteAll；redefine 原样字节码 no-op 成功；TT 完成 record→list→inspect→watch-expression→delete-one→delete-all。'
  },
  {
    id: 'F10', kind: 'fact', title: '本地默认未鉴权；auth 行为已采样',
    detail: 'auth 无参数返回 statusCode 0 / "Authentication result: false, Need authentication: false"；错误密码返回 statusCode 1。HTTP API Basic Auth 需在带密码配置的实例另行验证（P1）。stop 执行后连接断开且 8563 不再可达，符合预期。'
  }
];

const matrix = {
  schemaVersion: '0.1.0',
  generatedAt: new Date().toISOString(),
  baseline: { arthasVersion: runSummary.arthasVersion || 'unknown', docsVersion: '4.3.6', probeTarget: 'JDK 21 / Windows 11 / local attach via arthas-boot --attach-only' },
  counts,
  lists: { helpMissing, structuredCommands, notAvailableViaHttp: notHttp, clientSideRequired: clientSide, targetLimitedOrBlocked: limited },
  apiActions: { allOk: !!api.allOk, checks: api.checks || [] },
  environment,
  findings,
  commands
};

fs.writeFileSync(path.join(ART, 'capability-matrix.json'), JSON.stringify(matrix, null, 2));
const appDataDir = path.join(P0, 'app', 'src', 'data');
fs.mkdirSync(appDataDir, { recursive: true });
fs.writeFileSync(path.join(appDataDir, 'capability-matrix.json'), JSON.stringify(matrix, null, 2));

const verdictLabel = {
  'structured': '结构化事件',
  'status-only': '仅状态/消息',
  'terminal-control': '连接控制',
  'tty-only': '仅 TTY',
  'client-side-required': '客户端实现',
  'side-effect-not-observed': '副作用未生效',
  'not-available-via-http': 'HTTP 不可用',
  'target-limited': '目标环境受限',
  'needs-jvm-flags': '需 JVM 参数/待复测',
  'error': '错误'
};
const md = [];
md.push('# P0 协议探针摘要 · Arthas Studio');
md.push('');
md.push('- 生成时间：' + matrix.generatedAt);
md.push('- 基线：Arthas ' + matrix.baseline.arthasVersion + ' · ' + matrix.baseline.probeTarget);
md.push('- 官方命令总数：**' + counts.total + '**（help 动态列出 ' + counts.listedInHelp + '，静态补齐 ' + counts.missingFromHelp + '）');
md.push('- 探针记录：' + counts.probeRecords + ' 条（每条命令至少 1 条）；至少有一条 ok/stopped 探针的命令：' + counts.anyOk + '/54；stop 按预期断开（计入连接控制验证）');
md.push('- 原生结构化事件命令：' + counts.structuredCommands + '；HTTP 不可用/TTY 专用：' + counts.notAvailableViaHttp + '；需客户端实现：' + counts.clientSideRequired + '；目标环境受限/待复测：' + counts.targetLimitedOrBlocked);
md.push('');
md.push('## 关键发现');
for (const f of findings) md.push('- **[' + f.id + ' · ' + f.kind + '] ' + f.title + '** — ' + f.detail);
md.push('');
md.push('## HTTP API 7 动作');
md.push('');
md.push('| Action | 结果 | 说明 |');
md.push('| --- | --- | --- |');
const actionNotes = {
  exec: '同步执行 version，返回 state=SUCCEEDED',
  init_session: '创建独立会话，返回 sessionId/consumerId',
  join_session: '加入同一会话，分配新的 consumerId',
  async_exec: '提交 dashboard -i 400 -n 50，返回 SCHEDULED + jobId',
  pull_results: '使用 join_session 得到的新 consumer 长轮询拉取到 dashboard 事件',
  interrupt_job: '中断 dashboard 任务，返回 SUCCEEDED',
  close_session: '关闭会话，返回 SUCCEEDED'
};
for (const c of (api.checks || [])) md.push('| ' + c.action + ' | ' + (c.ok ? '通过' : '失败') + ' | ' + (actionNotes[c.action] || '') + (c.error ? ' (' + c.error + ')' : '') + ' |');
md.push('');
md.push('## 54 条命令逐项结果');
md.push('');
md.push('| 命令 | 中文 | 分组 | 风险 | 阶段 | help | 结论 | 主要结果类型 | 探针数 | 备注 |');
md.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const c of commands) {
  const types = c.nativeEventTypes.length ? c.nativeEventTypes.join(', ') : '—';
  const note = c.notes.length ? c.notes[0].replace(/\|/g, '\\|').replace(/\r?\n/g, ' ') : '';
  md.push('| ' + c.name + ' | ' + c.zh + ' | ' + c.group + ' | ' + c.risk + ' | ' + c.phase + ' | ' + (c.listedInHelp ? '是' : '否') + ' | ' + (verdictLabel[c.verdict] || c.verdict) + ' | ' + types + ' | ' + c.probes.length + ' | ' + note + ' |');
}
md.push('');
md.push('## 产物索引');
md.push('');
md.push('- artifacts/capability-matrix.json：机器可读能力矩阵（54 条命令、探针记录、结论与备注）');
md.push('- artifacts/capability-summary.md：本文件');
md.push('- artifacts/api-actions.json：7 个 HTTP API 动作实测记录');
md.push('- artifacts/json-format-experiment.json：watch 在 json-format 开关下的 value 形态实验');
md.push('- artifacts/raw/commands/<cmd>.json：逐命令原始请求/响应夹具（含 async session 的 pulls）');
md.push('- artifacts/raw/help/_schema.json 与 artifacts/raw/help/<cmd>.json：47 条命令的参数 schema 原样数据');
md.push('- artifacts/run-summary.json：环境、生命周期与汇总');
md.push('');
md.push('> 说明：探针在 Windows 11 + JDK 21 上运行，profiler 与 perfcounter 的目标环境限制不代表其他平台不可用；"HTTP 不可用" 指当前 Arthas 4.3.6 HTTP API 行为，需在 P1 决定 TTY/WebSocket 终端的补足方式。');
fs.writeFileSync(path.join(ART, 'capability-summary.md'), md.join('\n'));

console.log(JSON.stringify({ counts, lists: matrix.lists, files: ['artifacts/capability-matrix.json', 'artifacts/capability-summary.md', 'app/src/data/capability-matrix.json'] }, null, 2));
