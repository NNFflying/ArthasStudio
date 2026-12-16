export class ArthasClient {
  constructor(baseUrl = 'http://127.0.0.1:8563', options = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.username = options.username || null;
    this.password = options.password || null;
  }

  headers() {
    const headers = { 'content-type': 'application/json' };
    if (this.password != null) {
      const token = Buffer.from(this.username + ':' + this.password, 'utf8').toString('base64');
      headers.authorization = 'Basic ' + token;
    }
    return headers;
  }

  async request(action, payload = {}, options = {}) {
    const { timeoutMs = 30000 } = options;
    const started = Date.now();
    const res = await fetch(this.baseUrl + '/api', {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ action, ...payload }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    const elapsedMs = Date.now() - started;
    if (!res.ok && !json) {
      const error = new Error('Arthas API HTTP ' + res.status + ' for action ' + action);
      error.httpStatus = res.status;
      throw error;
    }
    return { ...json, _httpStatus: res.status, _elapsedMs: elapsedMs };
  }

  exec(command, options = {}) {
    const { execTimeout = 10000, sessionId, requestId } = options;
    const payload = { command, execTimeout: String(execTimeout) };
    if (sessionId) payload.sessionId = sessionId;
    if (requestId) payload.requestId = requestId;
    return this.request('exec', payload, { timeoutMs: execTimeout + 5000 });
  }

  initSession() { return this.request('init_session'); }
  joinSession(sessionId) { return this.request('join_session', { sessionId }); }
  asyncExec(sessionId, command) { return this.request('async_exec', { sessionId, command }); }
  pullResults(sessionId, consumerId, options = {}) {
    return this.request('pull_results', { sessionId, consumerId }, { timeoutMs: options.timeoutMs || 35000 });
  }
  interruptJob(sessionId) { return this.request('interrupt_job', { sessionId }); }
  closeSession(sessionId) { return this.request('close_session', { sessionId }); }
}

export function resultTypes(response) {
  const results = response && response.body && Array.isArray(response.body.results) ? response.body.results : [];
  return [...new Set(results.map((r) => r && r.type).filter(Boolean))];
}

export function commandStatus(response) {
  const results = response && response.body && Array.isArray(response.body.results) ? response.body.results : [];
  const status = results.find((r) => r && r.type === 'status');
  const enhancer = results.find((r) => r && r.type === 'enhancer');
  return { statusCode: status ? status.statusCode : null, message: status ? status.message : undefined, enhancer };
}
