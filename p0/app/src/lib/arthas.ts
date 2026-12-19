import { invoke } from '@tauri-apps/api/core';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:8563';

export interface ArthasHttpResponse {
  status: number;
  body: string;
}

export interface ArthasEvent {
  type: string;
  jobId?: number;
  statusCode?: number;
  message?: string;
  [key: string]: unknown;
}

export interface ArthasEnvelope {
  state?: string;
  sessionId?: string;
  consumerId?: string;
  body?: {
    command?: string;
    jobId?: number;
    jobStatus?: string;
    results?: ArthasEvent[];
    timeExpired?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ExecOutcome {
  raw: ArthasEnvelope;
  state: string | null;
  results: ArthasEvent[];
  timeExpired: boolean;
  jobStatus: string | null;
  elapsedMs: number;
}

export interface ConnectionInfo {
  arthasVersion: string;
  pid: number | null;
  sessionId: string | null;
  tunnelConnected: boolean;
}

export interface JavaProcess {
  pid: number;
  name: string;
  main: string;
  args: string;
  kind: 'jar' | 'class' | 'unknown' | string;
}

export interface JavaProcessList {
  javaHome: string | null;
  processes: JavaProcess[];
}

export interface AttachResult {
  pid: number;
  baseUrl: string;
  httpPort: number;
  telnetPort: number | null;
  version: string;
  reused: boolean;
  launcherPid: number | null;
}

export interface SshTunnelConfig {
  host: string;
  sshPort?: number;
  user?: string;
  remotePort?: number;
  localPort?: number;
  keyPath?: string;
}

export interface SshTunnelInfo {
  tunnelId: string;
  localPort: number;
  baseUrl: string;
  sshPort: number;
  remotePort: number;
  sshHost: string;
  sshUser: string | null;
}

export function normalizeBaseUrl(raw: string): string {
  let value = raw.trim();
  if (!value) return DEFAULT_BASE_URL;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'http://' + value;
  return value.replace(/\/+$/, '');
}

export function baseUrlLabel(baseUrl: string): string {
  return baseUrl
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^/@]*@/, '')
    .replace(/\/+$/, '');
}

/** True when the URL points at this machine (localhost / loopback), i.e. not a remote server. */
export function isLoopbackUrl(baseUrl: string): boolean {
  try {
    const hostname = new URL(normalizeBaseUrl(baseUrl)).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return hostname === 'localhost' || hostname === '::1' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return false;
  }
}

/** Split credentials embedded in a URL (http://user:pass@host:port) from the address itself. */
export function splitUrlCredentials(baseUrl: string): { baseUrl: string; username: string; password: string } {
  try {
    const url = new URL(normalizeBaseUrl(baseUrl));
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    url.username = '';
    url.password = '';
    return { baseUrl: url.toString().replace(/\/+$/, ''), username, password };
  } catch {
    return { baseUrl: normalizeBaseUrl(baseUrl), username: '', password: '' };
  }
}

/** Re-attach Basic-auth credentials to a URL (percent-encoding handled by the URL API). */
export function withUrlCredentials(baseUrl: string, username: string, password: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!username) return normalized;
  try {
    const url = new URL(normalized);
    url.username = username;
    url.password = password;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return normalized;
  }
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}

function safeSnippet(text: string, max = 220): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

export async function arthasPost<T = ArthasEnvelope>(
  baseUrl: string,
  body: Record<string, unknown>,
  timeoutMs = 15000
): Promise<{ status: number; json: T; elapsedMs: number }> {
  const normalized = normalizeBaseUrl(baseUrl);
  const started = Date.now();
  let status = 0;
  let text = '';

  if (isTauriRuntime()) {
    let res: ArthasHttpResponse;
    try {
      res = await invoke<ArthasHttpResponse>('arthas_post', {
        baseUrl: normalized,
        body,
        timeoutMs
      });
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : String(err));
    }
    status = res.status;
    text = res.body;
  } else {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(normalized + '/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      status = response.status;
      text = await response.text();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('请求超时：Arthas 在限定时间内没有返回结果');
      }
      throw new Error('浏览器预览无法直接连接 Arthas（受 CORS 限制）。请使用 Tauri 桌面端连接本地 Arthas。');
    } finally {
      window.clearTimeout(timer);
    }
  }

  if (status < 200 || status >= 300) {
    const snippet = safeSnippet(text);
    if (status === 401) {
      throw new Error(
        'Arthas HTTP 401（需要鉴权）：远程 Arthas 对非本机访问要求 Basic 鉴权，请填写与启动参数 --username/--password 一致的用户名和密码，或改用 SSH 隧道' +
          (snippet ? '；' + snippet : '')
      );
    }
    throw new Error('Arthas HTTP ' + status + (snippet ? '：' + snippet : ''));
  }

  let json: T;
  try {
    json = JSON.parse(text) as T;
  } catch {
    throw new Error('Arthas 返回非 JSON 响应（HTTP ' + status + '）：' + safeSnippet(text, 160));
  }
  return { status, json, elapsedMs: Date.now() - started };
}

export async function arthasExec(
  baseUrl: string,
  command: string,
  execTimeoutMs = 20000
): Promise<ExecOutcome> {
  const started = Date.now();
  const { json } = await arthasPost<ArthasEnvelope>(
    baseUrl,
    { action: 'exec', command, execTimeout: String(execTimeoutMs) },
    execTimeoutMs + 5000
  );
  const results = Array.isArray(json.body?.results) ? json.body!.results! : [];
  return {
    raw: json,
    state: typeof json.state === 'string' ? json.state : null,
    results,
    timeExpired: Boolean(json.body?.timeExpired),
    jobStatus: typeof json.body?.jobStatus === 'string' ? json.body.jobStatus : null,
    elapsedMs: Date.now() - started
  };
}

export async function testConnection(baseUrl: string): Promise<ConnectionInfo> {
  const normalized = normalizeBaseUrl(baseUrl);
  const versionOutcome = await arthasExec(normalized, 'version', 5000);
  // Run "session" after "version" and retry once: a brand-new SSH tunnel or a busy
  // Arthas instance occasionally drops the first parallel exec, which would leave
  // the PID unknown in the UI.
  const fetchSession = async () => {
    try {
      return await arthasExec(normalized, 'session', 5000);
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      return arthasExec(normalized, 'session', 5000).catch(() => null);
    }
  };
  const sessionOutcome = await fetchSession();
  const versionEvent = versionOutcome.results.find((r) => r.type === 'version');
  const version = versionEvent && typeof versionEvent.version === 'string' ? versionEvent.version : null;
  if (!version) {
    const statusEvent = versionOutcome.results.find((r) => r.type === 'status');
    const messageEvent = versionOutcome.results.find((r) => r.type === 'message');
    const detail =
      (statusEvent && typeof statusEvent.message === 'string' && statusEvent.message) ||
      (messageEvent && typeof messageEvent.message === 'string' && messageEvent.message) ||
      '未返回 version 事件';
    throw new Error('已连接 HTTP 服务，但 Arthas 响应异常：' + detail);
  }
  const sessionEvent = sessionOutcome?.results.find((r) => r.type === 'session');
  const pidRaw = sessionEvent?.javaPid;
  const pid = typeof pidRaw === 'number' ? pidRaw : typeof pidRaw === 'string' && pidRaw.trim() ? Number(pidRaw) : null;
  return {
    arthasVersion: version,
    pid: pid != null && Number.isFinite(pid) ? pid : null,
    sessionId: sessionEvent && typeof sessionEvent.sessionId === 'string' ? sessionEvent.sessionId : null,
    tunnelConnected: Boolean(sessionEvent?.tunnelConnected)
  };
}

export async function initSession(baseUrl: string): Promise<{ sessionId: string; consumerId: string }> {
  const { json } = await arthasPost<ArthasEnvelope>(baseUrl, { action: 'init_session' }, 8000);
  if (json.state !== 'SUCCEEDED' || typeof json.sessionId !== 'string' || typeof json.consumerId !== 'string') {
    throw new Error('init_session 失败：' + (json.state || '无响应状态'));
  }
  return { sessionId: json.sessionId, consumerId: json.consumerId };
}

export async function asyncExec(
  baseUrl: string,
  sessionId: string,
  command: string
): Promise<{ jobId: number; jobStatus: string | null; raw: ArthasEnvelope }> {
  const { json } = await arthasPost<ArthasEnvelope>(baseUrl, { action: 'async_exec', sessionId, command }, 8000);
  const jobId = json.body?.jobId;
  if ((json.state !== 'SCHEDULED' && json.state !== 'SUCCEEDED') || typeof jobId !== 'number') {
    const message = json.body ? (json.body as { message?: unknown }).message : undefined;
    throw new Error('async_exec 未调度成功：' + (typeof message === 'string' ? message : json.state || '未知错误'));
  }
  return {
    jobId,
    jobStatus: typeof json.body?.jobStatus === 'string' ? json.body.jobStatus : null,
    raw: json
  };
}

export async function pullResults(
  baseUrl: string,
  sessionId: string,
  consumerId: string,
  timeoutMs = 12000
): Promise<{ state: string | null; results: ArthasEvent[]; raw: ArthasEnvelope }> {
  const { json } = await arthasPost<ArthasEnvelope>(
    baseUrl,
    { action: 'pull_results', sessionId, consumerId },
    timeoutMs + 1500
  );
  return {
    state: typeof json.state === 'string' ? json.state : null,
    results: Array.isArray(json.body?.results) ? json.body!.results! : [],
    raw: json
  };
}

export async function interruptJob(baseUrl: string, sessionId: string): Promise<ArthasEnvelope> {
  const { json } = await arthasPost<ArthasEnvelope>(baseUrl, { action: 'interrupt_job', sessionId }, 6000);
  return json;
}

export async function closeSession(baseUrl: string, sessionId: string): Promise<ArthasEnvelope> {
  const { json } = await arthasPost<ArthasEnvelope>(baseUrl, { action: 'close_session', sessionId }, 6000);
  return json;
}

export async function listJavaProcesses(): Promise<JavaProcessList> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持发现本机 Java 进程。');
  }
  try {
    return await invoke<JavaProcessList>('list_java_processes');
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export async function attachJvm(pid: number): Promise<AttachResult> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持自动附加 Arthas。');
  }
  try {
    return await invoke<AttachResult>('attach_jvm', { pid });
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export interface ArthasArtifact {
  status: number;
  size: number;
  contentType: string;
  dataBase64: string;
}

/** Fetch a flat file under arthas-output/ through the Rust backend (webview fetch to :8563 is blocked by CSP/CORS). */
export async function getArthasArtifact(baseUrl: string, path: string): Promise<ArthasArtifact> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持下载 arthas-output 文件。');
  }
  try {
    return await invoke<ArthasArtifact>('arthas_get_artifact', { baseUrl: normalizeBaseUrl(baseUrl), path });
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

/** Save a text/binary download under the app data directory (<install>/app-data/downloads). */
export async function saveDownload(filename: string, content: string, isBase64 = false): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持保存下载文件。');
  }
  try {
    return await invoke<string>('save_download', { filename, content, isBase64 });
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

/** Open a local port forward to a remote Arthas HTTP API through the system OpenSSH client. */
export async function startSshTunnel(config: SshTunnelConfig): Promise<SshTunnelInfo> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持 SSH 隧道。');
  }
  try {
    return await invoke<SshTunnelInfo>('ssh_tunnel_start', { config });
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

/** Close an app-managed SSH tunnel (no-op when it is already gone). */
export async function stopSshTunnel(tunnelId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke('ssh_tunnel_stop', { tunnelId });
  } catch {
    // Best effort: the tunnel process may already have exited.
  }
}

export async function shutdownApp(baseUrl: string | null): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面端支持关闭程序。');
  }
  try {
    await invoke('shutdown_app', { baseUrl });
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
