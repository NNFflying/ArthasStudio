import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ArthasClient, resultTypes, commandStatus } from './lib/arthas-client.mjs';
import { COMMAND_NAMES } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const P0 = path.resolve(here, '..');
const ART = path.join(P0, 'artifacts');
const RAW = path.join(ART, 'raw');
const RAW_CMD = path.join(RAW, 'commands');
const RAW_HELP = path.join(RAW, 'help');
const TMP = path.join(ART, 'tmp');
const RUN = path.join(ART, 'run');
const DEMO_DIR = path.join(P0, 'demo-app');
const JAVA = process.env.JAVA_EXE || 'java';
const BOOT_JAR = path.join(P0, 'tools', 'arthas-boot.jar');
const DEMO_JAR = path.join(DEMO_DIR, 'target', 'demo-app.jar');
const BASE = 'http://127.0.0.1:8563';
const client = new ArthasClient(BASE);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fwd = (p) => p.replace(/\\/g, '/');

for (const d of [RAW, RAW_CMD, RAW_HELP, RUN, path.join(DEMO_DIR, 'arthas-output')]) fs.mkdirSync(d, { recursive: true });
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of [TMP, path.join(TMP, 'mc'), path.join(TMP, 'dump')]) fs.mkdirSync(d, { recursive: true });
for (const f of ['demo.out.log', 'demo.err.log', 'attach.out.log', 'attach.err.log']) fs.writeFileSync(path.join(RUN, f), '');

const probeFile = fwd(path.join(TMP, 'probe-file.txt'));
fs.writeFileSync(path.join(TMP, 'probe-file.txt'), 'hello-arthas\nline2\n');
const compileSrc = fwd(path.join(TMP, 'CompileProbe.java'));
fs.copyFileSync(path.join(here, 'CompileProbe.java'), path.join(TMP, 'CompileProbe.java'));
const mcOut = fwd(path.join(TMP, 'mc'));
const dumpDir = fwd(path.join(TMP, 'dump'));
const base64Out = fwd(path.join(TMP, 'probe-file.b64'));
const teeOut = fwd(path.join(TMP, 'tee-output.txt'));
const profOut = fwd(path.join(TMP, 'profiler-probe.collapsed'));
const jfrOut = fwd(path.join(TMP, 'probe-rec.jfr'));
const jfrDump = fwd(path.join(TMP, 'probe-dump.jfr'));

let demoProc = null;
let attachProc = null;
let demoStdout = '';
let demoStderr = '';
let attachStdout = '';
let attachStderr = '';
let demoPid = null;

const probesByCommand = new Map();
const fixturesByCommand = new Map();

function isContentType(t) {
  return !['message', 'welcome', 'input_status', 'command', 'enhancer', 'status', 'row_affect'].includes(t);
}
function uniqueTypes(results) {
  return [...new Set((results || []).map((r) => r && r.type).filter(Boolean))];
}
function collectStrings(value, out = [], depth = 0) {
  if (depth > 14 || value == null) return out;
  if (typeof value === 'string') { out.push(value); return out; }
  if (Array.isArray(value)) { for (const v of value) collectStrings(v, out, depth + 1); return out; }
  if (typeof value === 'object') {
    for (const k of Object.keys(value)) {
      const v = value[k];
      if (typeof v === 'string') out.push(v);
      collectStrings(v, out, depth + 1);
    }
  }
  return out;
}
function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 12) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] != null) return obj[key];
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const found = findKey(v, key, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}
function findHotfixClassFile(resp) {
  const strings = collectStrings(resp).map((s) => s.replace(/\\/g, '/'));
  return strings.find((s) => /HotfixTarget\.class$/i.test(s)) || null;
}
function findEntryId(resp) {
  const direct = findKey(resp, 'id');
  if (typeof direct === 'number' || typeof direct === 'string') return direct;
  for (const s of collectStrings(resp)) {
    const m = s.match(/"id"\s*:\s*(\d+)/);
    if (m) return m[1];
  }
  return null;
}
function findFileRecursive(dir, matcher) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findFileRecursive(full, matcher);
      if (nested) return nested;
    } else if (matcher.test(entry.name)) return full;
  }
  return null;
}

function recordProbe(name, rec, raw) {
  if (!probesByCommand.has(name)) probesByCommand.set(name, []);
  probesByCommand.get(name).push(rec);
  if (raw) {
    if (!fixturesByCommand.has(name)) fixturesByCommand.set(name, []);
    fixturesByCommand.get(name).push(raw);
  }
}

function recordExec(name, label, command, response, error, elapsed, opts = {}) {
  const results = (response && response.body && response.body.results) || [];
  const status = results.find((r) => r && r.type === 'status');
  const enhancer = results.find((r) => r && r.type === 'enhancer');
  const types = uniqueTypes(results);
  const contentTypes = types.filter(isContentType);
  const ok = !error && response && response.state === 'SUCCEEDED' && (!status || status.statusCode === 0);
  const rec = {
    label,
    transport: 'exec',
    command,
    state: response ? response.state : null,
    httpStatus: response ? response._httpStatus : null,
    elapsedMs: response && response._elapsedMs != null ? response._elapsedMs : elapsed,
    jobStatus: response && response.body ? response.body.jobStatus : null,
    timeExpired: response && response.body ? response.body.timeExpired : null,
    statusCode: status ? status.statusCode : null,
    statusMessage: (status && status.message) || (response && response.message) || null,
    enhancer: enhancer || null,
    resultTypes: types,
    contentTypes,
    contentEventCount: results.filter((r) => isContentType(r && r.type)).length,
    outcome: error ? 'transport-error' : (ok ? 'ok' : 'command-error'),
    error: error || null
  };
  const raw = { label, request: { action: 'exec', command, execTimeout: opts.execTimeout || null }, response: response || null, error: error || null };
  recordProbe(name, rec, raw);
  return { rec, response, error };
}

async function execProbe(name, label, command, opts = {}) {
  const execTimeout = opts.execTimeout || 12000;
  const started = Date.now();
  let response = null;
  let error = null;
  try {
    response = await client.exec(command, { execTimeout });
  } catch (e) {
    error = { name: e.name || 'Error', message: String(e.message || e) };
  }
  const elapsed = Date.now() - started;
  const out = recordExec(name, label, command, response, error, elapsed, { ...opts, execTimeout });
  const detail = out.rec.statusMessage || (error && error.message) || '';
  console.log('[exec] ' + name + ' / ' + label + ' -> ' + out.rec.outcome + ' [' + out.rec.contentTypes.join(',') + '] ' + elapsed + 'ms' + (detail && out.rec.outcome !== 'ok' ? ' :: ' + String(detail).slice(0, 140) : ''));
  return out;
}

async function runAsyncSession(command, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const init = await client.initSession();
  if (!init || init.state !== 'SUCCEEDED' || !init.sessionId) throw new Error('init_session failed: ' + JSON.stringify(init).slice(0, 300));
  const sessionId = init.sessionId;
  const consumerId = init.consumerId;
  const started = Date.now();
  const asyncResp = await client.asyncExec(sessionId, command);
  const jobId = asyncResp && asyncResp.body ? asyncResp.body.jobId : null;
  const deadline = started + timeoutMs;
  const pulls = [];
  const results = [];
  let interrupted = false;
  let timedOut = false;
  let statusSeen = false;
  let interruptResp = null;
  let closeResp = null;
  let error = null;
  try {
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      let pull;
      try {
        pull = await client.pullResults(sessionId, consumerId, { timeoutMs: Math.max(1500, Math.min(15000, remaining + 2000)) });
      } catch (e) {
        if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) { timedOut = true; break; }
        error = String(e.message || e);
        break;
      }
      const rs = (pull && pull.body && pull.body.results) || [];
      pulls.push({ state: pull.state, results: rs });
      results.push(...rs);
      if (rs.some((r) => r && r.type === 'status' && (jobId == null || r.jobId === jobId))) { statusSeen = true; break; }
      if (opts.stopWhen && opts.stopWhen(results)) break;
    }
    const hasStatus = results.some((r) => r && r.type === 'status' && (jobId == null || r.jobId === jobId));
    if (!hasStatus) {
      try {
        interruptResp = await client.interruptJob(sessionId);
        interrupted = true;
      } catch (e) {
        error = error || ('interrupt_job: ' + String(e.message || e));
      }
    }
  } finally {
    try { closeResp = await client.closeSession(sessionId); } catch (e) { closeResp = { error: String(e.message || e) }; }
  }
  return { init, sessionId, consumerId, asyncResp, jobId, pulls, results, interrupted, timedOut, statusSeen, interruptResp, closeResp, error, elapsedMs: Date.now() - started };
}

async function asyncProbe(name, label, command, opts = {}) {
  const started = Date.now();
  let session = null;
  let thrown = null;
  try {
    session = await runAsyncSession(command, opts);
  } catch (e) {
    thrown = { name: e.name || 'Error', message: String(e.message || e) };
  }
  if (!session) {
    const rec = { label, transport: 'async_session', command, state: null, httpStatus: null, outcome: 'error', error: thrown, resultTypes: [], contentTypes: [], contentEventCount: 0, elapsedMs: Date.now() - started };
    recordProbe(name, rec, { label, request: { action: 'async_session', command }, response: null, error: thrown });
    console.log('[async] ' + name + ' / ' + label + ' -> error ' + thrown.message);
    return { rec, results: [], session: null };
  }
  const types = uniqueTypes(session.results);
  const contentTypes = types.filter(isContentType);
  const status = session.results.find((r) => r && r.type === 'status');
  const enhancer = session.results.find((r) => r && r.type === 'enhancer');
  const outcome = session.error ? 'error' : (status ? (status.statusCode === 0 ? 'ok' : 'command-error') : (session.interrupted ? 'stopped-after-capture' : 'incomplete'));
  const rec = {
    label,
    transport: 'async_session',
    command,
    state: session.asyncResp ? session.asyncResp.state : null,
    httpStatus: session.asyncResp ? session.asyncResp._httpStatus : null,
    elapsedMs: session.elapsedMs,
    jobId: session.jobId,
    jobStatus: session.asyncResp && session.asyncResp.body ? session.asyncResp.body.jobStatus : null,
    pullsCount: session.pulls.length,
    interrupted: session.interrupted,
    timedOut: session.timedOut,
    statusCode: status ? status.statusCode : null,
    statusMessage: status && status.message ? status.message : null,
    enhancer: enhancer || null,
    resultTypes: types,
    contentTypes,
    contentEventCount: session.results.filter((r) => isContentType(r && r.type)).length,
    outcome,
    error: session.error || null
  };
  const raw = {
    label,
    request: { action: 'async_session', command },
    response: {
      init: { state: session.init && session.init.state, sessionIdTail: session.sessionId ? String(session.sessionId).slice(-6) : null, consumerIdTail: session.consumerId ? String(session.consumerId).slice(-4) : null },
      asyncExec: session.asyncResp,
      pulls: session.pulls,
      interrupt: session.interruptResp,
      close: session.closeResp
    },
    error: session.error || null
  };
  recordProbe(name, rec, raw);
  console.log('[async] ' + name + ' / ' + label + ' -> ' + outcome + ' [' + contentTypes.join(',') + '] events=' + rec.contentEventCount + ' pulls=' + rec.pullsCount + ' ' + rec.elapsedMs + 'ms' + (rec.timedOut ? ' (timedOut)' : '') + (rec.interrupted ? ' (interrupted)' : ''));
  return { rec, results: session.results, session };
}

function logChunk(procName, streamName, text) {
  if (procName === 'demo') {
    if (streamName === 'out') demoStdout += text; else demoStderr += text;
  } else {
    if (streamName === 'out') attachStdout += text; else attachStderr += text;
  }
  fs.appendFileSync(path.join(RUN, procName + '.' + streamName + '.log'), text);
}

async function startEnvironment() {
  let already = false;
  try {
    const r = await client.exec('version', { execTimeout: 1500 });
    if (r && r.state) already = true;
  } catch (e) { /* expected when port is free */ }
  if (already) throw new Error('Port 8563 already serves an Arthas instance. Stop it before running the probe.');
  if (!fs.existsSync(DEMO_JAR)) throw new Error('Missing demo jar: ' + DEMO_JAR);
  if (!fs.existsSync(BOOT_JAR)) throw new Error('Missing arthas-boot.jar: ' + BOOT_JAR);

  const jvmArgs = ['--add-opens', 'java.base/jdk.internal.perf=ALL-UNNAMED', '--add-exports', 'java.base/jdk.internal.perf=ALL-UNNAMED', '--add-opens', 'java.management/sun.management.counter.perf=ALL-UNNAMED', '--add-opens', 'java.management/sun.management.counter=ALL-UNNAMED'];
  demoProc = spawn(JAVA, [...jvmArgs, '-jar', DEMO_JAR], { cwd: DEMO_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  demoProc.stdout.on('data', (d) => logChunk('demo', 'out', d.toString()));
  demoProc.stderr.on('data', (d) => logChunk('demo', 'err', d.toString()));
  demoProc.on('error', (e) => { demoStderr += String(e); });

  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    const m = demoStdout.match(/DEMO_READY pid=(\d+)/);
    if (m) { demoPid = Number(m[1]); break; }
    if (demoProc.exitCode !== null) throw new Error('Demo app exited early: ' + demoStderr.slice(-900));
    await sleep(200);
  }
  if (!demoPid) throw new Error('Demo app did not become ready in 25s. stderr=' + demoStderr.slice(-900));
  fs.writeFileSync(path.join(RUN, 'demo.pid'), String(demoPid));
  console.log('[env] demo app ready pid=' + demoPid);

  attachProc = spawn(JAVA, ['-jar', BOOT_JAR, '--attach-only', '--http-port', '8563', '--telnet-port', '3658', String(demoPid)], { cwd: P0, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  attachProc.stdout.on('data', (d) => logChunk('attach', 'out', d.toString()));
  attachProc.stderr.on('data', (d) => logChunk('attach', 'err', d.toString()));
  attachProc.on('error', (e) => { attachStderr += String(e); });
  if (attachProc.pid) fs.writeFileSync(path.join(RUN, 'attach-launcher.pid'), String(attachProc.pid));

  const t1 = Date.now();
  let ready = false;
  while (Date.now() - t1 < 60000) {
    try {
      const r = await client.exec('version', { execTimeout: 2000 });
      if (r && r.state === 'SUCCEEDED') { ready = true; break; }
    } catch (e) { /* wait for agent */ }
    await sleep(700);
  }
  if (!ready) throw new Error('Arthas HTTP API not ready in 60s. attach.log=' + attachStdout.slice(-1200) + ' | ' + attachStderr.slice(-1200));
  console.log('[env] Arthas HTTP API ready at ' + BASE);
}

async function cleanup() {
  try { if (attachProc && attachProc.exitCode === null) attachProc.kill(); } catch (e) {}
  try { if (demoProc && demoProc.exitCode === null) demoProc.kill(); } catch (e) {}
  await sleep(500);
  try {
    if (demoProc && demoProc.exitCode === null) execFileSync('taskkill', ['/PID', String(demoProc.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch (e) {}
}

async function discoverHelp() {
  const helpResp = await client.exec('help', { execTimeout: 10000 });
  const helpEvent = (helpResp.body && helpResp.body.results || []).find((r) => r.type === 'help');
  if (!helpEvent) throw new Error('help did not return a help event');
  fs.writeFileSync(path.join(RAW, 'help.json'), JSON.stringify({ request: { action: 'exec', command: 'help' }, response: helpResp }, null, 2));
  fs.writeFileSync(path.join(RAW_HELP, '_index.json'), JSON.stringify({ request: { action: 'exec', command: 'help' }, response: helpResp }, null, 2));
  const schema = [];
  for (const cmd of helpEvent.commands) {
    let r = null;
    let err = null;
    try { r = await client.exec('help ' + cmd.name, { execTimeout: 8000 }); } catch (e) { err = { name: e.name || 'Error', message: String(e.message || e) }; }
    fs.writeFileSync(path.join(RAW_HELP, cmd.name + '.json'), JSON.stringify({ request: { action: 'exec', command: 'help ' + cmd.name }, response: r, error: err }, null, 2));
    const detailEvent = r && r.body && (r.body.results || []).find((x) => x.detailCommand);
    const d = detailEvent ? detailEvent.detailCommand : {};
    schema.push({
      name: cmd.name,
      summary: d.summary || cmd.summary || '',
      available: !err && r && r.state === 'SUCCEEDED' && commandStatus(r).statusCode === 0,
      arguments: d.arguments || [],
      options: d.options || [],
      usage: d.usage || null,
      description: d.description || null,
      rawTypes: resultTypes(r)
    });
  }
  fs.writeFileSync(path.join(RAW_HELP, '_schema.json'), JSON.stringify(schema, null, 2));
  recordExec('help', 'index', 'help', helpResp, null, helpResp._elapsedMs || 0, { execTimeout: 10000 });
  console.log('[help] listed=' + schema.length + ' commands');
  return { helpResp, helpEvent, schema, schemaByName: new Map(schema.map((s) => [s.name, s])) };
}

async function runApiActions() {
  const checks = [];
  const raw = {};
  const add = (action, ok, details) => checks.push({ action, ok: !!ok, ...details });

  try {
    const r = await client.exec('version', { execTimeout: 5000 });
    add('exec', r.state === 'SUCCEEDED', { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs, resultTypes: resultTypes(r) });
    raw.exec = { request: { action: 'exec', command: 'version', execTimeout: '5000' }, response: r };
  } catch (e) { add('exec', false, { error: String(e.message || e) }); raw.exec = { request: { action: 'exec', command: 'version' }, error: String(e.message || e) }; }

  let sessionId = null;
  let firstConsumerId = null;
  try {
    const r = await client.initSession();
    sessionId = r.sessionId || null;
    firstConsumerId = r.consumerId || null;
    add('init_session', r.state === 'SUCCEEDED' && !!sessionId && !!firstConsumerId, { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs, hasSessionId: !!sessionId, hasConsumerId: !!firstConsumerId });
    raw.init_session = { request: { action: 'init_session' }, response: { state: r.state, hasSessionId: !!sessionId, hasConsumerId: !!firstConsumerId } };
  } catch (e) { add('init_session', false, { error: String(e.message || e) }); raw.init_session = { request: { action: 'init_session' }, error: String(e.message || e) }; }

  let joinedConsumerId = null;
  if (sessionId) {
    try {
      const r = await client.joinSession(sessionId);
      joinedConsumerId = r.consumerId || null;
      add('join_session', r.state === 'SUCCEEDED' && !!joinedConsumerId && joinedConsumerId !== firstConsumerId, { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs, sameSession: r.sessionId === sessionId, consumerChanged: joinedConsumerId !== firstConsumerId });
      raw.join_session = { request: { action: 'join_session', sessionIdTail: sessionId.slice(-6) }, response: { state: r.state, sameSession: r.sessionId === sessionId, consumerChanged: joinedConsumerId !== firstConsumerId } };
    } catch (e) { add('join_session', false, { error: String(e.message || e) }); raw.join_session = { error: String(e.message || e) }; }
  }

  let jobId = null;
  if (sessionId) {
    try {
      const r = await client.asyncExec(sessionId, 'dashboard -i 400 -n 50');
      jobId = r.body ? r.body.jobId : null;
      add('async_exec', r.state === 'SCHEDULED' && jobId != null, { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs, jobId, jobStatus: r.body && r.body.jobStatus });
      raw.async_exec = { request: { action: 'async_exec', sessionIdTail: sessionId.slice(-6), command: 'dashboard -i 400 -n 50' }, response: { state: r.state, jobId, jobStatus: r.body && r.body.jobStatus } };
    } catch (e) { add('async_exec', false, { error: String(e.message || e) }); raw.async_exec = { error: String(e.message || e) }; }
  }

  const pulls = [];
  if (sessionId) {
    try {
      let gotDashboard = false;
      for (let i = 0; i < 5 && !gotDashboard; i++) {
        const p = await client.pullResults(sessionId, joinedConsumerId || firstConsumerId, { timeoutMs: 4000 });
        const rs = (p.body && p.body.results) || [];
        const has = rs.some((r) => r && r.type === 'dashboard');
        pulls.push({ index: i, state: p.state, types: uniqueTypes(rs), hasDashboard: has });
        if (has) gotDashboard = true;
      }
      add('pull_results', gotDashboard, { pulls, gotDashboard, viaJoinedConsumer: !!joinedConsumerId });
      raw.pull_results = { request: { action: 'pull_results', sessionIdTail: sessionId.slice(-6), joinedConsumer: !!joinedConsumerId }, pulls };
    } catch (e) { add('pull_results', false, { error: String(e.message || e), pulls }); raw.pull_results = { error: String(e.message || e), pulls }; }
  }

  if (sessionId) {
    try {
      const r = await client.interruptJob(sessionId);
      add('interrupt_job', r.state === 'SUCCEEDED', { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs, jobId: r.body && r.body.jobId, bodyJobStatus: r.body && r.body.jobStatus });
      raw.interrupt_job = { request: { action: 'interrupt_job', sessionIdTail: sessionId.slice(-6) }, response: { state: r.state, jobId: r.body && r.body.jobId, bodyJobStatus: r.body && r.body.jobStatus } };
    } catch (e) { add('interrupt_job', false, { error: String(e.message || e) }); raw.interrupt_job = { error: String(e.message || e) }; }
  }
  if (sessionId) {
    try {
      const r = await client.closeSession(sessionId);
      add('close_session', r.state === 'SUCCEEDED', { state: r.state, httpStatus: r._httpStatus, elapsedMs: r._elapsedMs });
      raw.close_session = { request: { action: 'close_session', sessionIdTail: sessionId.slice(-6) }, response: { state: r.state } };
    } catch (e) { add('close_session', false, { error: String(e.message || e) }); raw.close_session = { error: String(e.message || e) }; }
  }
  const actions = ['exec', 'init_session', 'join_session', 'async_exec', 'pull_results', 'interrupt_job', 'close_session'];
  const allOk = actions.every((a) => checks.some((c) => c.action === a && c.ok));
  console.log('[api] 7 actions: ' + checks.map((c) => c.action + '=' + (c.ok ? 'ok' : 'FAIL')).join(', '));
  return { generatedAt: new Date().toISOString(), baseUrl: BASE, actions, allOk, checks, raw };
}

const ctx = { hotfixClassFile: null, hotfixHash: null, orderHash: null, schemaByName: null, serverReachableAfterStop: null, heapdumpFile: null, heapdumpBytes: null };
let apiActions = null;
let jsonExperiment = null;

async function main() {
  await startEnvironment();
  const versionResp = await client.exec('version', { execTimeout: 5000 });
  const versionEvent = (versionResp.body?.results || []).find((r) => r.type === 'version');
  ctx.arthasVersion = versionEvent ? versionEvent.version : null;
  console.log('[env] Arthas version=' + ctx.arthasVersion);

  apiActions = await runApiActions();
  fs.writeFileSync(path.join(ART, 'api-actions.json'), JSON.stringify(apiActions, null, 2));

  const helpInfo = await discoverHelp();
  ctx.schemaByName = helpInfo.schemaByName;

  // --- plain JVM / config / basic commands ---
  await execProbe('version', 'read', 'version', { execTimeout: 10000 });
  await execProbe('session', 'read', 'session', { execTimeout: 10000 });
  await execProbe('jvm', 'read', 'jvm', { execTimeout: 15000 });
  await execProbe('memory', 'read', 'memory', { execTimeout: 15000 });
  await execProbe('dashboard', 'snapshot', 'dashboard -n 1 -i 1000', { execTimeout: 15000 });
  await execProbe('thread', 'top-2', 'thread -n 2', { execTimeout: 15000 });
  await execProbe('perfcounter', 'details', 'perfcounter -d', { execTimeout: 12000 });
  await execProbe('sysenv', 'list', 'sysenv', { execTimeout: 12000 });
  await execProbe('sysprop', 'list', 'sysprop', { execTimeout: 12000 });
  await execProbe('vmoption', 'list', 'vmoption', { execTimeout: 12000 });
  await execProbe('logger', 'list', 'logger', { execTimeout: 12000 });
  const mb = await execProbe('mbean', 'custom-mbean', 'mbean com.acme:type=OrderStats', { execTimeout: 12000 });
  if (mb.rec.outcome !== 'ok') await execProbe('mbean', 'threading', 'mbean java.lang:type=Threading', { execTimeout: 12000 });
  await execProbe('options', 'list', 'options', { execTimeout: 12000 });
  await execProbe('keymap', 'list', 'keymap', { execTimeout: 10000 });
  await execProbe('history', 'list', 'history', { execTimeout: 10000 });
  await execProbe('pwd', 'pwd', 'pwd', { execTimeout: 10000 });
  await execProbe('echo', 'hello', 'echo hello-arthas', { execTimeout: 10000 });
  await execProbe('cls', 'clear', 'cls', { execTimeout: 8000 });
  await execProbe('auth', 'no-arg', 'auth', { execTimeout: 8000 });
  await execProbe('auth', 'wrong-password', 'auth not-a-real-password', { execTimeout: 8000 });

  // --- files / pipelines / utilities ---
  await execProbe('cat', 'probe-file', 'cat ' + probeFile, { execTimeout: 10000 });
  await execProbe('base64', 'encode-file', 'base64 -i ' + probeFile + ' -o ' + base64Out, { execTimeout: 10000 });
  await execProbe('base64', 'decode-file', 'base64 -d -i ' + base64Out, { execTimeout: 10000 });
  await execProbe('grep', 'pipe-sysprop', 'sysprop java.version | grep java', { execTimeout: 10000 });
  await execProbe('plaintext', 'pipe-echo', 'echo hello-arthas | plaintext', { execTimeout: 10000 });
  await execProbe('wc', 'pipe-count', 'sysprop | wc -l', { execTimeout: 12000 });
  await execProbe('tee', 'pipe-tee', 'echo hello-tee | tee ' + teeOut, { execTimeout: 10000 });
  ctx.teeFileBytes = fs.existsSync(teeOut) ? fs.statSync(teeOut).size : null;
  await execProbe('wc', 'direct', 'wc -l', { execTimeout: 5000 });
  await execProbe('plaintext', 'direct', 'plaintext', { execTimeout: 5000 });

  // --- class & bytecode commands ---
  const scOrder = await execProbe('sc', 'order-details', 'sc -d -f com.acme.demo.OrderService', { execTimeout: 15000 });
  ctx.orderHash = findKey(scOrder.response, 'classLoaderHash') || null;
  await execProbe('classloader', 'list', 'classloader -l', { execTimeout: 12000 });
  await execProbe('classloader', 'tree', 'classloader -t', { execTimeout: 12000 });
  if (ctx.orderHash) await execProbe('classloader', 'urls', 'classloader -c ' + ctx.orderHash, { execTimeout: 10000 });
  await execProbe('classloader-metaspace', 'sample', 'classloader-metaspace --duration 1s --period 300ms --limit 5', { execTimeout: 15000 });
  await execProbe('sm', 'order-methods', 'sm -d com.acme.demo.OrderService', { execTimeout: 12000 });
  await execProbe('jad', 'order-source', 'jad --source-only com.acme.demo.OrderService', { execTimeout: 15000 });
  await execProbe('vmtool', 'getInstances', 'vmtool --action getInstances --className com.acme.demo.OrderService --limit 2', { execTimeout: 15000 });
  await execProbe('ognl', 'system-property', 'ognl \'@java.lang.System@getProperty("java.version")\'', { execTimeout: 12000 });
  const gs = await execProbe('getstatic', 'service-version', 'getstatic com.acme.demo.OrderService SERVICE_VERSION', { execTimeout: 12000 });
  if (gs.rec.outcome !== 'ok') await execProbe('getstatic', 'counter', 'getstatic com.acme.demo.OrderService COUNTER', { execTimeout: 12000 });
  const mcCmd = 'mc ' + (ctx.orderHash ? '-c ' + ctx.orderHash + ' ' : '') + compileSrc + ' -d ' + mcOut;
  await execProbe('mc', 'compile', mcCmd, { execTimeout: 20000 });

  await execProbe('dump', 'hotfix-class', 'dump -d ' + dumpDir + ' com.acme.demo.HotfixTarget', { execTimeout: 15000 });
  const scHotfix = await execProbe('sc', 'hotfix-details', 'sc -d com.acme.demo.HotfixTarget', { execTimeout: 12000 });
  ctx.hotfixHash = findKey(scHotfix.response, 'classLoaderHash') || ctx.orderHash;
  const dumpProbeRaw = fixturesByCommand.get('dump') && fixturesByCommand.get('dump')[0];
  ctx.hotfixClassFile = findHotfixClassFile(dumpProbeRaw && dumpProbeRaw.response);
  if (!ctx.hotfixClassFile) {
    const foundFile = findFileRecursive(path.join(TMP, 'dump'), /HotfixTarget\.class$/i);
    if (foundFile) ctx.hotfixClassFile = fwd(foundFile);
  }
  console.log('[hotswap] classFile=' + ctx.hotfixClassFile + ' hash=' + ctx.hotfixHash);

  // --- streaming observability probes ---
  await asyncProbe('watch', 'live', 'watch com.acme.demo.OrderService createOrder \'{params, returnObj, throwExp}\' -f -x 2 -n 3', { timeoutMs: 12000 });
  await asyncProbe('trace', 'two-invocations', 'trace -n 2 com.acme.demo.OrderService createOrder', { timeoutMs: 12000 });
  await asyncProbe('stack', 'two-callers', 'stack -n 2 com.acme.demo.OrderService createOrder', { timeoutMs: 12000 });
  await asyncProbe('monitor', 'two-cycles', 'monitor -c 1 com.acme.demo.OrderService createOrder', { timeoutMs: 12000, stopWhen: (rs) => rs.filter((r) => r && r.type === 'monitor').length >= 2 });
  const ttRun = await asyncProbe('tt', 'record-3', 'tt -t -n 3 com.acme.demo.OrderService createOrder', { timeoutMs: 12000 });
  await execProbe('tt', 'list', 'tt -l', { execTimeout: 12000 });
  const ttFrags = (ttRun.results || []).flatMap((r) => (r && Array.isArray(r.timeFragmentList)) ? r.timeFragmentList : []);
  const ttIndex = ttFrags.length ? ttFrags[ttFrags.length - 1].index : null;
  if (ttIndex != null) {
    await execProbe('tt', 'inspect', 'tt -i ' + ttIndex, { execTimeout: 10000 });
    await execProbe('tt', 'watch-expression', "tt -w 'params.length' -x 1 -i " + ttIndex, { execTimeout: 10000 });
    await execProbe('tt', 'delete-one', 'tt -d -i ' + ttIndex, { execTimeout: 10000 });
  }
  await execProbe('tt', 'delete-all', 'tt --delete-all', { execTimeout: 10000 });

  const lineList = await execProbe('line', 'list-lines', 'line --list-lines --class com.acme.demo.OrderService --method createOrder', { execTimeout: 12000 });
  const lineEvents = ((lineList.response && lineList.response.body && lineList.response.body.results) || []).filter((r) => r && r.type === 'line-list');
  const availableLines = lineEvents.flatMap((e) => e.lines || []);
  const targetLine = availableLines.includes(34) ? 34 : availableLines[availableLines.length - 1];
  if (targetLine != null) {
    await asyncProbe('line', 'probe-line', 'line --class com.acme.demo.OrderService --method createOrder --line ' + targetLine + " --express '{params, localVarMap}' -n 2 -x 2", { timeoutMs: 12000 });
  }

  // --- json-format experiment ---
  try {
    const setOpt = await execProbe('options', 'set-json-format-true', 'options json-format true', { execTimeout: 10000 });
    const watchMapCmd = "watch com.acme.demo.OrderService createOrder '#{ \"params\": params, \"returnObj\": returnObj }' -f -x 2 -n 1";
    const expSession = await runAsyncSession(watchMapCmd, { timeoutMs: 12000 });
    const watchEv = (expSession.results || []).find((r) => r.type === 'watch');
    jsonExperiment = {
      enabled: true,
      optionSetOutcome: setOpt.rec.outcome,
      command: watchMapCmd,
      watchEventCount: (expSession.results || []).filter((r) => r.type === 'watch').length,
      valueType: watchEv ? typeof watchEv.value : null,
      valueKeys: watchEv && watchEv.value && typeof watchEv.value === 'object' ? Object.keys(watchEv.value) : null,
      sample: watchEv ? JSON.stringify(watchEv).slice(0, 1000) : null,
      error: expSession.error || null
    };
  } catch (e) {
    jsonExperiment = { error: String(e.message || e) };
  } finally {
    try { await execProbe('options', 'set-json-format-false', 'options json-format false', { execTimeout: 10000 }); } catch (e) {}
  }
  fs.writeFileSync(path.join(ART, 'json-format-experiment.json'), JSON.stringify(jsonExperiment, null, 2));

  // --- profiler / jfr / heapdump ---
  await execProbe('profiler', 'list', 'profiler list', { execTimeout: 15000 });
  await execProbe('profiler', 'start', 'profiler start -e cpu', { execTimeout: 15000 });
  await execProbe('profiler', 'status', 'profiler status', { execTimeout: 10000 });
  await sleep(1200);
  await execProbe('profiler', 'stop', 'profiler stop --format collapsed --file ' + profOut, { execTimeout: 30000 });
  ctx.profilerOutputExists = fs.existsSync(profOut);

  const jfrStart = await execProbe('jfr', 'start', 'jfr start -n probe-rec --duration 3s -f ' + jfrOut, { execTimeout: 15000 });
  await execProbe('jfr', 'status', 'jfr status', { execTimeout: 10000 });
  const jfrText = collectStrings(jfrStart.response).join(' ');
  const jfrMatch = jfrText.match(/recording[\s=]+(\d+)/i);
  const jfrId = jfrMatch ? jfrMatch[1] : '1';
  ctx.jfrRecordingId = jfrId;
  await execProbe('jfr', 'dump', 'jfr dump -r ' + jfrId + ' -f ' + jfrDump, { execTimeout: 15000 });
  await execProbe('jfr', 'stop', 'jfr stop -r ' + jfrId, { execTimeout: 15000 });
  ctx.jfrDumpExists = fs.existsSync(jfrDump);

  await execProbe('heapdump', 'live', 'heapdump --live arthas-output/heapdump-probe.hprof', { execTimeout: 40000 });
  ctx.heapdumpFile = path.join(DEMO_DIR, 'arthas-output', 'heapdump-probe.hprof');
  ctx.heapdumpBytes = fs.existsSync(ctx.heapdumpFile) ? fs.statSync(ctx.heapdumpFile).size : null;

  // --- retransform (reversible) ---
  if (ctx.hotfixClassFile && ctx.hotfixHash) {
    await execProbe('retransform', 'apply', 'retransform -c ' + ctx.hotfixHash + ' ' + ctx.hotfixClassFile, { execTimeout: 15000 });
    const rtList = await execProbe('retransform', 'list', 'retransform -l', { execTimeout: 10000 });
    const entryId = findEntryId(rtList.response) || 1;
    await execProbe('retransform', 'delete-entry', 'retransform -d ' + entryId, { execTimeout: 10000 });
    await execProbe('retransform', 'trigger', 'retransform --classPattern com.acme.demo.HotfixTarget', { execTimeout: 10000 });
    await execProbe('retransform', 'delete-all', 'retransform --deleteAll', { execTimeout: 10000 });
  } else {
    const reason = 'dump did not yield HotfixTarget.class path or classloader hash';
    for (const n of ['retransform', 'redefine']) {
      const rec = { label: 'skipped', transport: 'none', command: null, outcome: 'skipped', error: { message: reason }, resultTypes: [], contentTypes: [], contentEventCount: 0, elapsedMs: 0 };
      recordProbe(n, rec, { label: 'skipped', reason });
      console.log('[skip] ' + n + ': ' + reason);
    }
  }
  await execProbe('reset', 'reset-all', 'reset', { execTimeout: 12000 });

  // --- redefine identical bytes (safe no-op) ---
  if (ctx.hotfixClassFile && ctx.hotfixHash) {
    await execProbe('redefine', 'apply', 'redefine -c ' + ctx.hotfixHash + ' ' + ctx.hotfixClassFile, { execTimeout: 20000 });
    await execProbe('version', 'after-redefine', 'version', { execTimeout: 8000 });
  }

  // --- shell-level helper commands via HTTP API ---
  await execProbe('jobs', 'list', 'jobs', { execTimeout: 8000 });
  await execProbe('kill', 'no-such-job', 'kill 99999', { execTimeout: 8000 });
  await execProbe('fg', 'no-such-job', 'fg 99999', { execTimeout: 8000 });
  await execProbe('bg', 'no-such-job', 'bg 99999', { execTimeout: 8000 });
  await execProbe('quit', 'quit-temp-session', 'quit', { execTimeout: 4000 });

  // --- stop last ---
  await execProbe('stop', 'stop-server', 'stop', { execTimeout: 8000 });
  await sleep(1200);
  let reachable = false;
  try {
    const r = await client.exec('version', { execTimeout: 2000 });
    reachable = !!(r && r.state);
  } catch (e) { reachable = false; }
  ctx.serverReachableAfterStop = reachable;

  // cleanup large heapdump file after recording metadata
  try { if (ctx.heapdumpFile && fs.existsSync(ctx.heapdumpFile)) fs.unlinkSync(ctx.heapdumpFile); } catch (e) {}
}

let runError = null;
try {
  await main();
} catch (e) {
  runError = { name: e.name || 'Error', message: String(e.message || e), stack: e.stack || null };
  console.error('[probe] FAILED: ' + (e.stack || e));
} finally {
  // ensure every command gets at least one record
  for (const name of COMMAND_NAMES) {
    if (!probesByCommand.has(name)) {
      const rec = { label: 'missing', transport: 'none', command: null, outcome: runError ? 'not-run' : 'missing', error: runError ? { message: runError.message } : null, resultTypes: [], contentTypes: [], contentEventCount: 0, elapsedMs: 0 };
      recordProbe(name, rec, { label: 'missing', reason: runError ? runError.message : 'no probe executed' });
    }
  }
  for (const [name, arr] of fixturesByCommand) fs.writeFileSync(path.join(RAW_CMD, name + '.json'), JSON.stringify({ command: name, probes: arr }, null, 2));
  const attachLauncherExit = attachProc ? attachProc.exitCode : null;
  const summary = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    probeHost: { platform: process.platform, node: process.version, java: JAVA },
    arthasVersion: ctx.arthasVersion || null,
    apiActions: apiActions ? { allOk: apiActions.allOk, checks: apiActions.checks.map((c) => ({ action: c.action, ok: c.ok, state: c.state, gotDashboard: c.gotDashboard, viaJoinedConsumer: c.viaJoinedConsumer, sameSession: c.sameSession, consumerChanged: c.consumerChanged })) } : null,
    help: ctx.schemaByName ? { listedCount: ctx.schemaByName.size, listedNames: [...ctx.schemaByName.keys()], missingFromHelp: COMMAND_NAMES.filter((n) => !ctx.schemaByName.has(n)) } : null,
    jsonFormatExperiment: jsonExperiment,
    environment: { demoPid, attachLauncherExit, serverReachableAfterStop: ctx.serverReachableAfterStop, heapdumpBytes: ctx.heapdumpBytes, profilerOutputExists: ctx.profilerOutputExists || false, jfrDumpExists: ctx.jfrDumpExists || false, jfrRecordingId: ctx.jfrRecordingId || null, teeFileBytes: ctx.teeFileBytes != null ? ctx.teeFileBytes : null },
    hotswap: { classFile: ctx.hotfixClassFile, classloaderHash: ctx.hotfixHash, orderClassloaderHash: ctx.orderHash },
    commands: COMMAND_NAMES.map((name) => ({ name, probes: probesByCommand.get(name) || [] })),
    runError
  };
  fs.writeFileSync(path.join(ART, 'run-summary.json'), JSON.stringify(summary, null, 2));
  await cleanup();
  const failed = runError ? 1 : 0;
  console.log('[probe] done. runError=' + (runError ? runError.message : 'none') + '; summary=' + path.join(ART, 'run-summary.json'));
  process.exitCode = failed;
}
