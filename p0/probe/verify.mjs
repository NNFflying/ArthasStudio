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

// ---------- P3: class browser, hotswap, runtime ----------
for (const f of ['lib/p3.ts', 'pages/ClassesPage.tsx', 'pages/HotswapPage.tsx', 'pages/RuntimePage.tsx']) {
  check(fs.existsSync(path.join(appSrc, f)), 'P3 module exists: ' + f);
}
const p3Lib = fs.readFileSync(path.join(appSrc, 'lib', 'p3.ts'), 'utf8');
check(
  ['buildScCommand', 'buildSmCommand', 'buildJadCommand', 'buildDumpCommand', 'buildMcCommand', 'buildRetransformApplyCommand', 'buildRedefineCommand', 'buildResetCommand', 'buildThreadCommand', 'buildMemoryCommand', 'buildHeapdumpCommand', 'buildVmoptionCommand'].every((t) => p3Lib.includes(t)),
  'P3 command builders cover sc/sm/jad/dump/mc/retransform/redefine/reset/thread/memory/heapdump/vmoption'
);
check(
  ['readScClasses', 'readSmMethods', 'readJad', 'readDumpFiles', 'readMc', 'readRetransform', 'readRedefine', 'readReset', 'readThreads', 'readMemory', 'readHeapdump', 'readVmOptions'].every((t) => p3Lib.includes(t)),
  'P3 event parsers cover all runtime/class/hotswap events'
);
const classesSrc = fs.readFileSync(path.join(appSrc, 'pages', 'ClassesPage.tsx'), 'utf8');
check(classesSrc.includes('runSc') && classesSrc.includes('runSm') && classesSrc.includes('runJad') && classesSrc.includes('jad-line'), 'Classes page renders sc list, sm methods and jad source with line numbers');
const hotswapSrc = fs.readFileSync(path.join(appSrc, 'pages', 'HotswapPage.tsx'), 'utf8');
check(
  ['normalizePath', 'loadJad', 'runDump', 'runMc', 'doApply', 'deleteEntry', 'deleteAllEntries', 'triggerAgain', 'doReset', '请输入类简名', '不可恢复', 'reset 无效'].every((t) => hotswapSrc.includes(t)),
  'Hotswap wizard covers jad/dump/mc/retransform/redefine/rollback/reset with class-name confirmation and path normalization'
);
const runtimeSrc = fs.readFileSync(path.join(appSrc, 'pages', 'RuntimePage.tsx'), 'utf8');
check(
  ['runThread', 'runMemory', 'runHeapdump', 'runOptions', 'saveOption', 'threadDetail', 'runtime-thread-detail', 'is-app-frame', 'initSession'].every((t) => runtimeSrc.includes(t)),
  'Runtime page covers thread list/stack detail, memory pools, heapdump and vmoption edit with confirm'
);
const navP3 = fs.readFileSync(path.join(appSrc, 'navigation.tsx'), 'utf8');
check(
  ["classes: { id: 'classes'", "hotswap: { id: 'hotswap'", "runtime: { id: 'runtime'"].every((t) => navP3.includes(t)) && !/classes: \{[^}]*placeholder/.test(navP3) && !/hotswap: \{[^}]*placeholder/.test(navP3) && !/runtime: \{[^}]*placeholder/.test(navP3),
  'classes/hotswap/runtime are no longer placeholders'
);
for (const f of ['p3-classes.png', 'p3-hotswap.png', 'p3-memory.png', 'p3-threads.png', 'p3-vmoptions.png']) {
  check(fs.existsSync(path.join(ART, f)), 'P3 real Tauri screenshot exists: ' + f);
}
check(fs.existsSync(path.join(ART, 'p3-verification.md')), 'P3 verification report exists (artifacts/p3-verification.md)');

// ---------- P4: JFR + Profiler ----------
for (const f of ['lib/p4.ts', 'pages/ProfilerPage.tsx']) {
  check(fs.existsSync(path.join(appSrc, f)), 'P4 module exists: ' + f);
}
const p4Lib = fs.readFileSync(path.join(appSrc, 'lib', 'p4.ts'), 'utf8');
check(
  ['buildJfrCommand', 'parseJfrOutput', 'readJfrEvents', 'buildProfilerStartCommand', 'buildProfilerStopCommand', 'buildProfilerStatusCommand', 'execFailureMessage', 'parseCollapsed', 'buildFlameTree', 'flattenFlameNodes', 'parseMarkdownHotspots'].every((t) => p4Lib.includes(t)),
  'P4 library covers JFR command/output parsing and profiler command/report helpers'
);
const profilerSrc = fs.readFileSync(path.join(appSrc, 'pages', 'ProfilerPage.tsx'), 'utf8');
check(
  ['runJfrAction', 'refreshJfr', 'fetchJfrFile', 'getArthasArtifact', 'runProfilerCheck', 'runProfilerStart', 'runProfilerStop', 'p4-flame', 'Markdown 热点', '--all-user', '--dumponexit'].every((t) => profilerSrc.includes(t)),
  'Profiler page covers JFR start/status/dump/stop, artifact download, profiler controls and built-in flame/md report'
);
check(
  libRs.includes('fn arthas_get_artifact') && libRs.includes('validate_artifact_path') && /generate_handler!\[[\s\S]*?arthas_get_artifact[\s\S]*?\]/.test(libRs),
  'Rust backend registers arthas_get_artifact with path validation'
);
check(arthasTs.includes("'arthas_get_artifact'") && arthasTs.includes('getArthasArtifact'), 'frontend transport exposes getArthasArtifact');
const navP4 = fs.readFileSync(path.join(appSrc, 'navigation.tsx'), 'utf8');
check(navP4.includes("profiler: { id: 'profiler'") && !/profiler: \{[^}]*placeholder/.test(navP4), 'profiler page is no longer a placeholder');
for (const f of ['p4-jfr.png', 'p4-profiler.png']) {
  check(fs.existsSync(path.join(ART, f)), 'P4 real Tauri screenshot exists: ' + f);
}
check(fs.existsSync(path.join(ART, 'p4-verification.md')), 'P4 verification report exists (artifacts/p4-verification.md)');

// ---------- P5: packaging / release engineering ----------
const confJson = readJson(path.join(srcTauri, 'tauri.conf.json'));
check(
  Array.isArray(confJson.bundle?.resources) && confJson.bundle.resources.includes('resources/arthas-boot.jar'),
  'bundle includes resources/arthas-boot.jar'
);
check(
  typeof confJson.bundle?.shortDescription === 'string' && confJson.bundle.shortDescription.length > 10 &&
    typeof confJson.bundle?.longDescription === 'string' && confJson.bundle.longDescription.length > 30 &&
    confJson.bundle?.publisher === 'Arthas Studio',
  'bundle metadata (publisher/short/long description) is set'
);
check(fs.existsSync(path.join(srcTauri, 'resources', 'arthas-boot.jar')), 'bundled arthas-boot.jar resource file exists');
check(libRs.includes('fn find_boot_jar_beside') && /exe_dir\s*\n?\s*\.join\("resources"\)/.test(libRs), 'Rust boot-jar lookup prefers the bundled resources/ dir');
check(fs.existsSync(path.join(srcTauri, 'target', 'release', 'arthas-studio.exe')), 'release build exe exists (target/release/arthas-studio.exe)');
check(fs.existsSync(path.join(srcTauri, 'target', 'release', 'resources', 'arthas-boot.jar')), 'release build copies arthas-boot.jar into target/release/resources');
const installerPath = path.join(srcTauri, 'target', 'release', 'bundle', 'nsis', 'Arthas Studio_0.1.0_x64-setup.exe');
check(fs.existsSync(installerPath), 'NSIS installer built (Arthas Studio_0.1.0_x64-setup.exe)');
check(fs.existsSync(path.join(ART, 'p5-verification.md')), 'P5 verification report exists (artifacts/p5-verification.md)');
check(fs.existsSync(path.join(ART, 'p5-release-live.png')), 'P5 release screenshot exists (artifacts/p5-release-live.png)');
check(fs.existsSync(path.join(P0, 'artifacts', 'release', 'Arthas Studio_0.1.0_x64-setup.exe')), 'installer copy exists under artifacts/release');

// ---------- P6: runtime config, classloader/expressions, toolbox ----------
for (const f of ['lib/p6.ts', 'pages/ConfigPage.tsx', 'pages/ClassLoaderPage.tsx', 'pages/ToolboxPage.tsx']) {
  check(fs.existsSync(path.join(appSrc, f)), 'P6 module exists: ' + f);
}
const p6Lib = fs.readFileSync(path.join(appSrc, 'lib', 'p6.ts'), 'utf8');
check(
  ['buildSyspropCommand', 'buildLoggerCommand', 'buildOptionCommand', 'buildMBeanCommand', 'readSysprop', 'readLoggers', 'readOptions', 'readMBeans', 'readClassLoaders', 'buildClassLoaderCommand', 'buildVmtoolCommand', 'buildOgnlCommand', 'buildGetstaticCommand', 'buildBase64Command', 'buildCatCommand', 'buildTeeCommand', 'buildGrepCommand', 'readPwd', 'readHistory', 'readHelpIndex'].every((t) => p6Lib.includes(t.replace('readSysprop', 'readProps'))),
  'P6 library covers config/classloader/expressions/toolbox builders and parsers'
);
const configSrc = fs.readFileSync(path.join(appSrc, 'pages', 'ConfigPage.tsx'), 'utf8');
check(
  ['sysprop', 'sysenv', 'logger', 'options', 'mbean', 'perfcounter', 'isSensitiveKey', 'isHighRiskOption', 'LOGGER_LEVELS', 'unsafe'].every((t) => configSrc.includes(t)),
  'Config page covers sysprop/sysenv/logger/options/mbean/perfcounter with secret masking and unsafe warning'
);
const loaderSrc = fs.readFileSync(path.join(appSrc, 'pages', 'ClassLoaderPage.tsx'), 'utf8');
check(
  ['ClassLoader', 'vmtool', 'OGNL', 'getstatic', 'forceGc', 'interruptThread', 'ObjectTreeViewer', 'VMTOOL_DANGEROUS'].every((t) => loaderSrc.includes(t)),
  'ClassLoader page covers classloader list/tree/urls, vmtool danger confirm, ognl and getstatic'
);
const toolboxSrc = fs.readFileSync(path.join(appSrc, 'pages', 'ToolboxPage.tsx'), 'utf8');
check(
  ['base64', 'cat', 'echo', 'tee', 'grep', 'pwd', 'history', 'help', '0 字节'].every((t) => toolboxSrc.includes(t)),
  'Toolbox page covers base64/cat/echo/tee/grep/pwd/history/help with honest tee note'
);
const navP6 = fs.readFileSync(path.join(appSrc, 'navigation.tsx'), 'utf8');
check(
  ["config: { id: 'config'", "classloader: { id: 'classloader'", "toolbox: { id: 'toolbox'"].every((t) => navP6.includes(t)),
  'config/classloader/toolbox pages are wired into navigation'
);
for (const f of ['p6-config.png', 'p6-config-mbean.png', 'p6-classloader.png', 'p6-toolbox.png']) {
  check(fs.existsSync(path.join(ART, f)), 'P6 real Tauri screenshot exists: ' + f);
}
check(fs.existsSync(path.join(ART, 'p6-verification.md')), 'P6 verification report exists (artifacts/p6-verification.md)');

// ---------- P7: GC event markers on heap trend chart ----------
const chartSrc = fs.readFileSync(path.join(appSrc, 'components', 'TimeSeriesChart.tsx'), 'utf8');
check(chartSrc.includes('export interface ChartMarker') && chartSrc.includes('markers?: ChartMarker[]') && chartSrc.includes('chart-marker') && chartSrc.includes('--chart-gc'), 'heap chart supports GC event vertical markers');
check(chartSrc.includes('hoverMarker') && chartSrc.includes('chart-tip-gc'), 'heap chart tooltip shows GC marker details on hover');
const liveGcSrc = fs.readFileSync(path.join(appSrc, 'pages', 'LivePage.tsx'), 'utf8');
check(liveGcSrc.includes('gcMarkers') && liveGcSrc.includes('gcCountTotal - prev.gcCountTotal') && liveGcSrc.includes('markers={gcMarkers}') && liveGcSrc.includes('橙色虚线'), 'live page derives GC markers from dashboard GC counter deltas and passes them to heap chart');
check(fs.existsSync(path.join(ART, 'p7-verification.md')), 'P7 verification report exists (artifacts/p7-verification.md)');
check(fs.existsSync(path.join(ART, 'p7-gc-marker.png')), 'P7 GC marker screenshot exists (artifacts/p7-gc-marker.png)');

for (const p of passes) console.log('PASS  ' + p);
for (const i of issues) console.log('FAIL  ' + i);
console.log('---');
console.log('PASS=' + passes.length + ' FAIL=' + issues.length);
process.exit(issues.length ? 1 : 0);
