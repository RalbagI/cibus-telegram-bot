const hosts = new Set(['127.0.0.1', '[::1]', 'cubit']);
const routes = new Set(['/api/v1/balance', '/api/v1/auth/status']);
const states = new Set(['IDLE', 'AWAITING_OTP', 'AUTHENTICATED']);
export class SourceError extends Error {
  constructor(kind, retryAt) {
    super('Cubit: ' + kind);
    this.kind = kind;
    this.retryAt = retryAt;
  }
}
export function normalizeBase(raw) {
  const u = new URL(raw);
  if (!['http:', 'https:'].includes(u.protocol) || !hosts.has(u.hostname) ||
      u.username || u.password || u.search || u.hash || u.pathname !== '/') {
    throw new SourceError('invalid-address');
  }
  return u.origin;
}
export class Cubit {
  constructor(base, token, transport = fetch, now = Date.now) {
    this.base = normalizeBase(base);
    if (typeof token !== 'string' || !/^[!-~]{16,512}$/.test(token)) throw new SourceError('invalid-token');
    Object.assign(this, { token, transport, now });
  }
  async read(path) {
    if (!routes.has(path)) throw new SourceError('unsupported');
    let response;
    try {
      response = await this.transport(this.base + path, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: {'X-API-Token': this.token, accept: 'application/json'}
      });
    } catch { throw new SourceError('unavailable'); }
    if ([401, 403].includes(response.status)) throw new SourceError('token');
    if (response.status === 503 && path.endsWith('/balance')) throw new SourceError('sign-in');
    if (response.status === 429) {
      const raw = response.headers.get('Retry-After')?.trim() ?? '';
      const now = this.now();
      const retryAt = /^\d{1,9}$/.test(raw) ? now + Number(raw) * 1000 :
        /^[A-Za-z]{3}, .+ GMT$/.test(raw) ? Date.parse(raw) : NaN;
      throw new SourceError('rate-limited', Number.isFinite(retryAt) && retryAt > now
        ? Math.min(retryAt, now + 86400000) : undefined);
    }
    if (!response.ok) throw new SourceError('unavailable');
    try {
      const reader = response.body.getReader(), chunks = [];
      let total = 0;
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          total += item.value.byteLength;
          if (total > 32768) throw new SourceError('invalid-data');
          chunks.push(Buffer.from(item.value));
        }
      } finally { await reader.cancel().catch(() => {}); }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { throw new SourceError('invalid-data'); }
  }
  async status() {
    const raw = await this.read('/api/v1/auth/status');
    if (!states.has(raw?.state)) throw new SourceError('invalid-data');
    return raw.state;
  }
  async balance() {
    const raw = await this.read('/api/v1/balance');
    const checked = typeof raw?.checked_at === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw.checked_at)
      ? Date.parse(raw.checked_at) : NaN;
    const now = this.now();
    if (raw?.currency !== 'ILS' || !Number.isSafeInteger(raw.balance_agorot) ||
        raw.balance_agorot < 0 || !Number.isFinite(checked) || checked > now + 60000) throw new SourceError('invalid-data');
    if (now - checked > 3600000) throw new SourceError('stale');
    return {agorot: raw.balance_agorot, checked};
  }
}
