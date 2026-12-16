import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const P0 = path.resolve(here, '..');
const ART = path.join(P0, 'artifacts');
const issues = [];
const passes = [];
function check(cond, message) {
  if (cond) passes.push(message);
  else issues.push(message);
}
function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const matrixPath = path.join(ART, 'capability-matrix.json');
check(fs.existsSync(matrixPath), 'capability-matrix.json exists');
const matrix = readJson(matrixPath);
const names = matrix.commands.map((c) => c.name).sort();
const manifestNames = COMMANDS.map((c) => c.name).sort();
check(matrix.commands.length === 54, 'matrix has 54 commands (got ' + matrix.commands.length + ')');
check(new Set(names).size === 54, 'matrix command names are unique');
check(JSON.stringify(names) === JSON.stringify(manifestNames), 'matrix command names match static manifest (54)');
check(matrix.counts.total === 54, 'counts.total = 54');
check(matrix.counts.listedInHelp === 47, 'counts.listedInHelp = 47');
check(matrix.counts.missingFromHelp === 7, 'counts.missingFromHelp = 7');
check(matrix.counts.probeRecords === matrix.commands.reduce((s, c) => s + c.probes.length, 0), 'counts.probeRecords matches sum of probes');
check(matrix.counts.probeRecords >= 54, 'probeRecords >= 54 (got ' + matrix.counts.probeRecords + ')');
check(matrix.commands.every((c) => c.probes.length >= 1), 'every command has at least one probe record');
check(matrix.commands.every((c) => fs.existsSync(path.join(P0, c.fixture))), 'every command fixture file exists');
check(matrix.counts.structuredCommands === matrix.commands.filter((c) => c.structured).length, 'structuredCommands count matches per-command flags');
check(matrix.commands.filter((c) => c.listedInHelp).length === 47, '47 commands are marked listedInHelp');
check(Array.isArray(matrix.findings) && matrix.findings.length === 10, '10 findings recorded');

const api = readJson(path.join(ART, 'api-actions.json'));
const actions = ['exec', 'init_session', 'join_session', 'async_exec', 'pull_results', 'interrupt_job', 'close_session'];
check(api.allOk === true, 'api-actions allOk = true');
check(actions.every((a) => api.checks.some((c) => c.action === a && c.ok)), 'all 7 HTTP API actions passed');
check(api.checks.some((c) => c.action === 'pull_results' && c.gotDashboard && c.viaJoinedConsumer), 'pull_results consumed via joined consumer and got dashboard');
check(matrix.apiActions.allOk === true, 'matrix embeds allOk = true');

const exp = readJson(path.join(ART, 'json-format-experiment.json'));
check(exp.enabled === true && exp.watchEventCount === 1 && exp.valueType === 'string', 'json-format experiment captured (watch value stays string)');

const helpSchema = readJson(path.join(ART, 'raw', 'help', '_schema.json'));
check(helpSchema.length === 47, 'help detail schema has 47 commands');
check(helpSchema.every((s) => Array.isArray(s.options) && s.usage), 'help detail schema includes usage/options');

const missing = matrix.lists.helpMissing.slice().sort();
check(JSON.stringify(missing) === JSON.stringify(['bg', 'fg', 'jobs', 'kill', 'plaintext', 'quit', 'wc']), 'help missing list matches measured 7 shell/pipeline commands');

const appMatrixPath = path.join(P0, 'app', 'src', 'data', 'capability-matrix.json');
check(fs.existsSync(appMatrixPath), 'frontend data copy exists');
if (fs.existsSync(appMatrixPath)) {
  const a = readJson(appMatrixPath);
  const b = readJson(matrixPath);
  check(a.commands.length === 54 && b.commands.length === 54 && JSON.stringify(a.counts) === JSON.stringify(b.counts), 'frontend data copy is in sync with artifacts matrix');
}

const summaryPath = path.join(ART, 'capability-summary.md');
check(fs.existsSync(summaryPath), 'capability-summary.md exists');
if (fs.existsSync(summaryPath)) {
  const md = fs.readFileSync(summaryPath, 'utf8');
  check(md.includes('54 条命令逐项结果') && md.includes('HTTP API 7 动作'), 'summary contains required sections');
}

const distIndex = path.join(P0, 'app', 'dist', 'index.html');
check(fs.existsSync(distIndex), 'frontend dist/index.html exists (run npm run build)');
const srcTauri = path.join(P0, 'app', 'src-tauri');
for (const f of ['Cargo.toml', 'build.rs', 'src/main.rs', 'src/lib.rs', 'tauri.conf.json', 'capabilities/default.json', 'icons/icon.ico']) {
  check(fs.existsSync(path.join(srcTauri, f)), 'Tauri scaffold file exists: ' + f);
}

check(fs.existsSync(path.join(ART, 'tauri-window.png')), 'real Tauri window screenshot exists (artifacts/tauri-window.png)');
check(fs.existsSync(path.join(srcTauri, 'target', 'debug', 'arthas-studio.exe')), 'Tauri debug exe exists (built via tauri build --debug --no-bundle)');
const cargoToml = fs.readFileSync(path.join(srcTauri, 'Cargo.toml'), 'utf8');
check(cargoToml.includes('crate-type = ["rlib"]'), 'Cargo.toml uses desktop rlib crate-type for windows-gnu link');

// ---------- P1: real connection, live monitor, embedded terminal ----------
const appSrc = path.join(P0, 'app', 'src');
const p1Modules = [
  'lib/arthas.ts',
  'lib/format.ts',
  'state/ConnectionContext.tsx',
  'state/LiveContext.tsx',
  'components/ConnectionForm.tsx',
  'components/ConnectionDialog.tsx',
  'components/TimeSeriesChart.tsx',
  'pages/LivePage.tsx',
  'pages/ConsolePage.tsx'
];
for (const f of p1Modules) check(fs.existsSync(path.join(appSrc, f)), 'P1 frontend module exists: ' + f);

const pkg = readJson(path.join(P0, 'app', 'package.json'));
const apiDep = pkg.dependencies ? pkg.dependencies['@tauri-apps/api'] : null;
check(typeof apiDep === 'string' && /^\^?2\.13/.test(apiDep), 'P1 dependency @tauri-apps/api matches Tauri 2.13 (got ' + apiDep + ')');

const libRs = fs.readFileSync(path.join(srcTauri, 'src', 'lib.rs'), 'utf8');
check(libRs.includes('fn arthas_post') && /generate_handler!\[[\s\S]*?arthas_post[\s\S]*?\]/.test(libRs), 'Rust backend registers arthas_post Tauri command');
check(libRs.includes('read_chunked') && libRs.includes('MAX_BODY_BYTES'), 'Rust HTTP client handles chunked responses and 16 MiB body limit');
check(libRs.includes('#[cfg(test)]') && (libRs.match(/#\[test\]/g) || []).length >= 7, 'Rust backend has >= 7 unit tests (HTTP + JVM discovery)');

const arthasTs = fs.readFileSync(path.join(appSrc, 'lib', 'arthas.ts'), 'utf8');
check(
  ['init_session', 'async_exec', 'pull_results', 'interrupt_job', 'close_session'].every((a) => arthasTs.includes("'" + a + "'")),
  'frontend transport implements all streaming API actions'
);
const liveCtx = fs.readFileSync(path.join(appSrc, 'state', 'LiveContext.tsx'), 'utf8');
check(liveCtx.includes('dashboard -n 1 -i 500') && liveCtx.includes('parseDashboardEvent'), 'live monitor polls dashboard and parses real events');
const consolePage = fs.readFileSync(path.join(appSrc, 'pages', 'ConsolePage.tsx'), 'utf8');
check(
  ['watch', 'trace', 'stack', 'monitor'].every((c) => consolePage.includes("'" + c + "'")) && consolePage.includes('isStreamingCommand'),
  'terminal routes continuous commands through streaming sessions'
);
check(consolePage.includes('TraceNodeView') && consolePage.includes('TerminalEventView'), 'terminal renders structured trace/watch/event views');
const connForm = fs.readFileSync(path.join(appSrc, 'components', 'ConnectionForm.tsx'), 'utf8');
check(connForm.includes('useId') && connForm.includes('htmlFor={inputId}'), 'connection form uses unique input ids (no duplicate DOM ids)');

// ---------- P1.5: startup JVM picker + manual switching ----------
for (const f of ['state/JvmPickerContext.tsx', 'components/JvmPickerDialog.tsx']) {
  check(fs.existsSync(path.join(appSrc, f)), 'P1.5 frontend module exists: ' + f);
}
check(
  libRs.includes('fn list_java_processes') && libRs.includes('fn attach_jvm') && libRs.includes('find_boot_jar'),
  'Rust backend lists local JVMs and auto-attaches Arthas'
);
check(
  libRs.includes('stop_managed') && libRs.includes('on_window_event') && libRs.includes('WindowEvent::CloseRequested'),
  'managed attach cleanup runs on window close and exit'
);
check(
  arthasTs.includes("'list_java_processes'") && arthasTs.includes("'attach_jvm'"),
  'frontend transport exposes list_java_processes and attach_jvm'
);
const pickerCtx = fs.readFileSync(path.join(appSrc, 'state', 'JvmPickerContext.tsx'), 'utf8');
check(
  pickerCtx.includes('listJavaProcesses') && pickerCtx.includes('attachJvm') && pickerCtx.includes('connect(result.baseUrl)'),
  'JVM picker refreshes jps list and connects to the attached baseUrl'
);
const pickerDialog = fs.readFileSync(path.join(appSrc, 'components', 'JvmPickerDialog.tsx'), 'utf8');
check(
  pickerDialog.includes('选择正在运行的 Java 进程') && pickerDialog.includes('切换并监控') && pickerDialog.includes('继续监控'),
  'JVM picker dialog supports startup selection and manual target switching'
);
const appTsx = fs.readFileSync(path.join(appSrc, 'App.tsx'), 'utf8');
check(
  appTsx.includes('JvmPickerProvider') && appTsx.includes('openPicker') && appTsx.includes('isTauriRuntime()'),
  'app auto-opens JVM picker at startup in Tauri runtime'
);
const livePageSrc = fs.readFileSync(path.join(appSrc, 'pages', 'LivePage.tsx'), 'utf8');
const sidebarSrc = fs.readFileSync(path.join(appSrc, 'components', 'Sidebar.tsx'), 'utf8');
const connDialogSrc = fs.readFileSync(path.join(appSrc, 'components', 'ConnectionDialog.tsx'), 'utf8');
check(
  [livePageSrc, consolePage, sidebarSrc, connDialogSrc].every((src) => src.includes('openPicker')),
  'manual JVM switching is reachable from live page, terminal, sidebar and connection dialog'
);
const runDebug = fs.readFileSync(path.join(P0, 'app', 'scripts', 'run-debug.ps1'), 'utf8');
check(
  runDebug.includes('ARTHAS_STUDIO_JAVA_HOME') && runDebug.includes('ARTHAS_STUDIO_BOOT_JAR'),
  'run-debug.ps1 exports JDK and arthas-boot discovery env vars'
);
const reportMd = fs.readFileSync(path.join(ART, 'p1-verification.md'), 'utf8');
check(reportMd.includes('P1.5 补充验收'), 'P1 verification report covers startup JVM picker and switching');

// ---------- P1.6: memory-pool ordering/chart toggle + close-app button ----------
const livePageP16 = fs.readFileSync(path.join(appSrc, 'pages', 'LivePage.tsx'), 'utf8');
check(
  ['heapPoolRank', 'survivorRank', 'nonheapPoolRank', 'orderPools'].every((token) => livePageP16.includes(token)),
  'memory pools use deterministic Eden -> Survivor -> Old -> Metaspace ordering'
);
check(
  livePageP16.includes('PoolBarGroup') && livePageP16.includes('pool-view-toggle') && livePageP16.includes("'arthas-studio-pool-view'") && livePageP16.includes('柱状图'),
  'memory pool card supports persisted bar-chart toggle'
);
check(
  libRs.includes('fn shutdown_app') && libRs.includes('stop_arthas_endpoint') && /generate_handler!\[[\s\S]*?shutdown_app[\s\S]*?\]/.test(libRs),
  'Rust backend registers shutdown_app (stop Arthas + exit)'
);
check(arthasTs.includes("'shutdown_app'") && arthasTs.includes('shutdownApp'), 'frontend transport exposes shutdownApp');
check(fs.existsSync(path.join(appSrc, 'components', 'CloseAppDialog.tsx')), 'close-app confirm dialog component exists');
const closeDialogSrc = fs.readFileSync(path.join(appSrc, 'components', 'CloseAppDialog.tsx'), 'utf8');
check(
  closeDialogSrc.includes('shutdownApp') && closeDialogSrc.includes('断开并关闭') && closeDialogSrc.includes('不会结束目标 Java 进程'),
  'close-app dialog explains stop semantics before quitting'
);
const sidebarP16 = fs.readFileSync(path.join(appSrc, 'components', 'Sidebar.tsx'), 'utf8');
check(
  sidebarP16.includes('close-app-btn') && sidebarP16.includes('CloseAppDialog') && sidebarP16.includes('关闭程序'),
  'sidebar exposes visible close-app button wired to confirm dialog'
);
const reportP16 = fs.readFileSync(path.join(ART, 'p1-verification.md'), 'utf8');
check(reportP16.includes('P1.6'), 'P1 verification report covers pool views and close-app button');

const p1Shots = [
  'p1-live-1440.png',
  'p1-live-1440-lower.png',
  'p1-live-dark-1440.png',
  'p1-live-1100.png',
  'p1-pools-bar-chart.png',
  'p1-pools-bar-chart-1100.png',
  'p1-console-1440.png',
  'p1-console-trace-1440.png',
  'p1-console-dark-1440.png',
  'p1-console-1100.png',
  'p1-connect-dialog.png',
  'p1-live-error.png'
];
for (const f of p1Shots) check(fs.existsSync(path.join(ART, f)), 'P1 real Tauri screenshot exists: ' + f);
check(fs.existsSync(path.join(ART, 'p1-verification.md')), 'P1 verification report exists (artifacts/p1-verification.md)');

// ---------- P2: watch / trace+stack / tt / line / task center ----------
const p2Modules = [
  'lib/observation.ts',
  'state/TaskContext.tsx',
  'components/ObjectTreeViewer.tsx',
  'components/StreamToolbar.tsx',
  'pages/WatchPage.tsx',
  'pages/TracePage.tsx',
  'pages/TtPage.tsx',
  'pages/LinePage.tsx',
  'pages/TasksPage.tsx'
];
for (const f of p2Modules) check(fs.existsSync(path.join(appSrc, f)), 'P2 module exists: ' + f);

const watchSrc = fs.readFileSync(path.join(appSrc, 'pages', 'WatchPage.tsx'), 'utf8');
check(watchSrc.includes('buildWatchCommand') && watchSrc.includes('ObjectTreeViewer') && watchSrc.includes('durationStats') && watchSrc.includes('downloadText'), 'Watch workbench builds command, renders object tree, stats and exports');
const traceSrc = fs.readFileSync(path.join(appSrc, 'pages', 'TracePage.tsx'), 'utf8');
check(traceSrc.includes('flattenCalls') && traceSrc.includes('aggregateHotspots') && traceSrc.includes('TraceNodeRow') && traceSrc.includes('复制调用栈'), 'Trace/Stack workbench renders call trees, hotspots and grouped stacks');
const ttSrc = fs.readFileSync(path.join(appSrc, 'pages', 'TtPage.tsx'), 'utf8');
check(ttSrc.includes('tt -l') && ttSrc.includes('tt --delete-all') && ttSrc.includes('tt -w') && ttSrc.includes('--replay-times') && ttSrc.includes('ThreadLocal'), 'TT workbench supports record list, inspect, watch expression, replay confirm and cleanup');
const lineSrc = fs.readFileSync(path.join(appSrc, 'pages', 'LinePage.tsx'), 'utf8');
check(lineSrc.includes('buildLineListCommand') && lineSrc.includes('line-chip') && lineSrc.includes('localVarMap') && lineSrc.includes('--stack-depth'), 'Line workbench discovers lines, selects line chips and probes with expressions');
const tasksSrc = fs.readFileSync(path.join(appSrc, 'pages', 'TasksPage.tsx'), 'utf8');
check(tasksSrc.includes('activeTasks') && tasksSrc.includes('historyTasks') && tasksSrc.includes('全部停止') && tasksSrc.includes('查看结果'), 'Task center shows active/history tasks with stop/remove/open actions');
const taskCtxSrc = fs.readFileSync(path.join(appSrc, 'state', 'TaskContext.tsx'), 'utf8');
check(taskCtxSrc.includes('initSession') && taskCtxSrc.includes('asyncExec') && taskCtxSrc.includes('pullResults') && taskCtxSrc.includes('interruptJob') && taskCtxSrc.includes('closeSession') && taskCtxSrc.includes('stripAnsi'), 'Task orchestrator runs independent sessions, stops and closes them, strips ANSI');
const topbarP2 = fs.readFileSync(path.join(appSrc, 'components', 'Topbar.tsx'), 'utf8');
check(topbarP2.includes('topbar-tasks') && topbarP2.includes('useTasks'), 'Topbar exposes active task count entry');
const navP2 = fs.readFileSync(path.join(appSrc, 'navigation.tsx'), 'utf8');
check(
  ["watch: { id: 'watch'", "trace: { id: 'trace'", "tt: { id: 'tt'", "line: { id: 'line'", "tasks: { id: 'tasks'"].every((token) => navP2.includes(token)) &&
    !/watch: \{[^}]*placeholder/.test(navP2) && !/trace: \{[^}]*placeholder/.test(navP2) && !/tt: \{[^}]*placeholder/.test(navP2) && !/line: \{[^}]*placeholder/.test(navP2) && !/tasks: \{[^}]*placeholder/.test(navP2),
  'watch/trace/tt/line/tasks are no longer placeholders'
);
for (const f of ['p2-trace.png', 'p2-stack.png', 'p2-tt.png', 'p2-line.png', 'p2-tasks.png']) {
  check(fs.existsSync(path.join(ART, f)), 'P2 real Tauri screenshot exists: ' + f);
}
check(fs.existsSync(path.join(ART, 'p2-verification.md')), 'P2 verification report exists (artifacts/p2-verification.md)');

for (const p of passes) console.log('PASS  ' + p);
for (const i of issues) console.log('FAIL  ' + i);
console.log('---');
console.log('PASS=' + passes.length + ' FAIL=' + issues.length);
process.exit(issues.length ? 1 : 0);
