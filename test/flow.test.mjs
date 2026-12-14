import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.mjs';
import { Cubit, normalizeBase, SourceError } from '../src/cubit.mjs';
import { Telegram } from '../src/telegram.mjs';
import { Bot, localTime, amount, shekels } from '../src/bot.mjs';

const owner = 998;
const baseTime = Date.parse('2026-12-14T10:00:00Z');
const serviceKey = 'synthetic-local-api-token';
function fixture(t, cfg = {}, when = baseTime) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cibus-tests-'));
  const state = path.join(dir, 'state');
  const key = path.join(dir, 'key');
  const stores = [];
  let now = when, agorot = 12345, error, lose = false, reads = 0;
  const open = () => {const s = new Store(state, key); stores.push(s); return s;};
  const store = open(), sent = [], requests = [];
  store.set('config', {owner, ...cfg});
  const source = new Cubit('http://127.0.0.1:8080', serviceKey, async (url, opts) => {
    requests.push([new URL(url).pathname, opts.method]);
    assert.equal(opts.headers['X-API-Token'], serviceKey);
    if (error) return error instanceof Error ? Promise.reject(error) : Response.json({}, {status: error});
    if (url.endsWith('/status')) return Response.json({state: 'AUTHENTICATED', masked_target: 'HIDDEN'});
    reads++;
    return Response.json({balance_agorot: agorot, currency: 'ILS', checked_at: new Date(now).toISOString(), hidden_field: 'PRIVATE'});
  }, () => now);
  const telegram = new Telegram('123456:' + 'x'.repeat(24), async (url, opts) => {
    assert(url.endsWith('/sendMessage'));
    sent.push(JSON.parse(opts.body));
    if (lose) throw Error('simulated send timeout');
    return Response.json({ok: true, result: {message_id: sent.length}});
  });
  t.after(() => {stores.forEach(s => s.close()); rmSync(dir, {recursive: true, force: true});});
  const makeBot = s => new Bot(s, source, telegram, () => now);
  return {store, bot: makeBot(store), sent, requests, reopen: () => makeBot(open()),
    move: m => {now += m * 60000;}, balance: n => {agorot = n;}, fail: e => {error = e;},
    lose: () => {lose = true;}, reads: () => reads, state};
}
const msg = (text, id = owner, type = 'private', extras = {}) =>
  ({message: {chat: {id, type}, from: {id}, text, ...extras}});
const pairCode = 'a'.repeat(24);

test('Cubit adapter uses real HTTP on loopback and only the documented GET routes', async t => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({method: req.method, url: req.url, token: req.headers['x-api-token']});
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/status') ? {state: 'AUTHENTICATED', masked_target: 'secret'} :
      {balance_agorot: 321, currency: 'ILS', checked_at: new Date(baseTime).toISOString(), restaurant_id: 'not shown'}));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const c = new Cubit('http://127.0.0.1:' + server.address().port, serviceKey, fetch, () => baseTime);
  assert.equal(await c.status(), 'AUTHENTICATED');
  assert.deepEqual(await c.balance(), {agorot: 321, checked: baseTime});
  await assert.rejects(c.read('/api/v1/auth/credentials'), {kind: 'unsupported'});
  assert.deepEqual(requests, [
    {method: 'GET', url: '/api/v1/auth/status', token: serviceKey},
    {method: 'GET', url: '/api/v1/balance', token: serviceKey}
  ]);
});
test('doubtful origins cannot receive the local API token', () => {
  for (const url of ['https://example.com', 'http://cubit@outside.invalid', 'http://127.0.0.1/private',
    'http://cubit:8080?redirect=true', 'http://cubit:8080#fragment', 'file:///tmp/sample', 'http://localhost.example']) {
    assert.throws(() => normalizeBase(url));
  }
  assert.equal(normalizeBase('http://cubit:8080'), 'http://cubit:8080');
  assert.equal(normalizeBase('http://[::1]:8080'), 'http://[::1]:8080');
});
test('only valid timestamped ILS integer balances are accepted, including zero', async () => {
  const record = {balance_agorot: 0, currency: 'ILS', checked_at: '2026-12-14T12:00:00+02:00'};
  const c = raw => new Cubit('http://127.0.0.1', serviceKey, async () => Response.json(raw), () => baseTime);
  assert.deepEqual(await c(record).balance(), {agorot: 0, checked: baseTime});
  for (const patch of [{balance_agorot: '25'}, {balance_agorot: 1.5}, {balance_agorot: -1},
    {currency: 'USD'}, {checked_at: 'yesterday'}, {checked_at: '2027-01-01T00:00:00Z'}]) {
    await assert.rejects(c({...record, ...patch}).balance(), {kind: 'invalid-data'});
  }
  await assert.rejects(c({...record, checked_at: '2026-12-14T08:00:00Z'}).balance(), {kind: 'stale'});
});
test('redirects cannot forward the Cubit token', async () => {
  const c = new Cubit('http://127.0.0.1', serviceKey, async (_, opts) => {
    assert.equal(opts.redirect, 'error');
    throw Error('would redirect');
  });
  await assert.rejects(c.balance(), {kind: 'unavailable'});
});
test('oversized provider payloads fail closed', async () => {
  const c = new Cubit('http://127.0.0.1', serviceKey, async () => Response.json({x: 'x'.repeat(33000)}));
  await assert.rejects(c.balance(), {kind: 'invalid-data'});
});
test('source errors are translated without exposing response body', async () => {
  for (const [status, kind] of [[401,'token'],[403,'token'],[429,'rate-limited'],[503,'sign-in'],[502,'unavailable']]) {
    const c = new Cubit('http://127.0.0.1', serviceKey, async () => Response.json({secret: 'hidden'}, {status}));
    await assert.rejects(c.balance(), {kind});
  }
});
test('pairing works once, only from a private chat, and expires', async t => {
  const f = fixture(t, {owner: null, pairCode, pairExpires: baseTime + 60000});
  await f.bot.update(msg('/start ' + pairCode, owner, 'group'));
  await f.bot.update(msg('/start ' + 'b'.repeat(24)));
  assert.equal(f.sent.length, 0);
  await f.bot.update(msg('/start ' + pairCode));
  await f.bot.update(msg('/start ' + pairCode, 777));
  assert.equal(f.store.get('config').owner, owner);
  assert.equal(f.store.get('config').pairCode, null);
  assert.equal(f.sent.length, 1);
  const g = fixture(t, {owner: null, pairCode, pairExpires: baseTime - 1});
  await g.bot.update(msg('/start ' + pairCode));
  assert.equal(g.sent.length, 0);
});
test('owner-only and direct-only: foreign chats and group/forwarded commands never read Cubit', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/balance', 123));
  await f.bot.update(msg('/balance', owner, 'group'));
  await f.bot.update(msg('/balance', owner, 'private', {forward_origin: {type: 'user'}}));
  assert.equal(f.requests.length, 0);
  assert.equal(f.sent.length, 0);
});
test('balance is formatted accurately; only the owner receives it and repeat reads are throttled', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/balance'));
  await f.bot.update(msg('/balance'));
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].chat_id, owner);
  assert.match(f.sent[0].text, /₪123\.45/);
  assert.doesNotMatch(f.sent[0].text, /PRIVATE/);
});
test('status reveals no account or OTP details', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/status'));
  assert.match(f.sent[0].text, /פעיל/);
  assert.doesNotMatch(f.sent[0].text, /HIDDEN/);
});
test('there is no write, purchase or credentials command', async t => {
  const f = fixture(t);
  for (const command of ['/pay 10', '/order', '/login secret', '/otp 123456']) await f.bot.update(msg(command));
  assert.deepEqual(f.requests, []);
});
test('alerts and scheduled reads are disabled by default', async t => {
  const f = fixture(t);
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  assert.equal(f.sent.length, 0);
});
test('low funds alerts once per crossing, even after restarting', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/low 50'));
  f.balance(4999);
  await f.bot.scheduled();
  f.move(15); await f.reopen().scheduled();
  assert.equal(f.sent.filter(m => /נמוכה/.test(m.text)).length, 1);
  f.balance(5000); f.move(15); await f.bot.scheduled();
  f.balance(0); f.move(15); await f.bot.scheduled();
  assert.equal(f.sent.filter(m => /נמוכה/.test(m.text)).length, 2);
  await f.bot.update(msg('/low off'));
  const prior = f.reads();
  f.move(15); await f.bot.scheduled();
  assert.equal(f.reads(), prior);
});
test('daily balances use Jerusalem time and never repeat after a restart', async t => {
  const f = fixture(t, {}, baseTime - 60000);
  await f.bot.update(msg('/daily 12:00'));
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  f.move(1); await f.bot.scheduled();
  f.move(20); await f.reopen().scheduled();
  assert.equal(f.reads(), 1);
  f.move(1440); await f.bot.scheduled();
  assert.equal(f.reads(), 2);
});
test('nighttime is silent regardless of the configured threshold', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-14T21:30:00Z'));
  await f.bot.update(msg('/low 50')); f.balance(0);
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  assert.equal(localTime(Date.parse('2026-07-01T09:00:00Z')).time, '12:00');
});
test('daily and low notices are combined instead of sending two messages', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/low 100'));
  await f.bot.update(msg('/daily 12:00'));
  f.balance(9999); await f.bot.scheduled();
  assert.equal(f.sent.length, 3);
  assert.match(f.sent[2].text, /נמוכה/);
});
test('an uncertain Telegram delivery is not replayed on restart', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/daily 12:00'));
  f.lose(); await assert.rejects(f.bot.scheduled());
  f.move(15); await f.reopen().scheduled();
  assert.equal(f.sent.length, 2);
});
test('session expiry alerts once and recovers without attempting any authentication', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/low 50'));
  f.fail(503); await f.bot.scheduled();
  f.move(15); await f.bot.scheduled();
  assert.equal(f.sent.filter(m => /לא פעיל/.test(m.text)).length, 1);
  f.fail(null); f.move(15); await f.bot.scheduled();
  f.fail(503); f.move(15); await f.bot.scheduled();
  assert.equal(f.sent.filter(m => /לא פעיל/.test(m.text)).length, 2);
  assert(f.requests.every(([url, method]) => url === '/api/v1/balance' && method === 'GET'));
});
test('threshold parsing uses exact agorot without float rounding', () => {
  assert.equal(amount('13,09'), 1309); assert.equal(amount('19.9'), 1990);
  assert.equal(amount('0'), undefined); assert.equal(amount('1e2'), undefined);
  assert.equal(amount('1.009'), undefined); assert.equal(shekels(33), '₪0.33');
  assert.equal(shekels(Number.MAX_SAFE_INTEGER), '₪90071992547409.91');
});
test('state and credentials are encrypted at rest', t => {
  const f = fixture(t);
  f.store.set('config', {owner, token: 'synthetic secret not for storage in clear'});
  const wal = readFileSync(path.join(f.state, 'bot.sqlite-wal'));
  assert(!wal.includes(Buffer.from('synthetic secret not for storage in clear')));
  assert.equal(f.store.get('config').token, 'synthetic secret not for storage in clear');
});
test('a pending daily summary does not keep polling a signed-out session every minute', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/daily 12:00'));
  f.fail(503);
  await f.bot.scheduled();
  f.move(1); await f.reopen().scheduled();
  f.move(13); await f.bot.scheduled();
  assert.equal(f.requests.length, 1);
  assert.equal(f.sent.filter(m => /לא פעיל/.test(m.text)).length, 1);
  f.fail(null); f.move(1); await f.bot.scheduled();
  assert.equal(f.requests.length, 2);
  assert.equal(f.sent.filter(m => /יתרת סיבוס:/.test(m.text)).length, 1);
});

test('retry delays grow on recurring failure and reset after the due summary succeeds', async t => {
  const f = fixture(t);
  await f.bot.update(msg('/daily 12:00'));
  f.fail(502); await f.bot.scheduled();
  f.move(1); await f.reopen().scheduled();
  assert.equal(f.requests.length, 1);
  f.move(1); await f.bot.scheduled();
  f.move(3); await f.bot.scheduled();
  assert.equal(f.requests.length, 2);
  f.move(1); f.fail(null); await f.bot.scheduled();
  assert.equal(f.requests.length, 3);
  assert.equal(f.store.get('alerts').failures, 0);
  assert.equal(f.store.get('alerts').retryAt, 0);
});

test('Cubit Retry-After timestamps and delays prevent early scheduled reads', async t => {
  for (const retryAfter of ['1800', 'Mon, 14 Dec 2026 10:30:00 GMT']) {
    let now = baseTime;
    const f = fixture(t);
    const requests = [];
    const source = new Cubit('http://127.0.0.1', serviceKey, async () => {
      requests.push(now);
      return Response.json({}, {status: 429, headers: {'Retry-After': retryAfter}});
    }, () => now);
    const bot = new Bot(f.store, source, {send: async () => {}}, () => now);
    await bot.update(msg('/daily 12:00'));
    await bot.scheduled();
    now += 29 * 60000;
    await bot.scheduled();
    assert.equal(requests.length, 1);
    now += 60000;
    await bot.scheduled();
    assert.equal(requests.length, 2);
  }
});

test('Telegram long poll accepts a shutdown abort signal', async () => {
  const stop = new AbortController();
  const telegram = new Telegram('123456:' + 'x'.repeat(24), async (_, {signal}) => {
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once: true}));
  });
  const pending = telegram.updates(0, stop.signal);
  stop.abort();
  await assert.rejects(pending, /Telegram request failed/);
});

test('month-end mode uses a quiet daily check and warns at the user’s real start threshold', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-26T07:59:00Z'));
  f.balance(45000);
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  await f.bot.update(msg('/monthend on'));
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  f.move(1); await f.bot.scheduled();
  assert.equal(f.reads(), 1);
  assert.equal(f.sent.length, 1); // Configuration reply, no premature warning.
  f.move(60); await f.reopen().scheduled();
  assert.equal(f.reads(), 1);
  f.move(1380); await f.bot.scheduled();
  assert.equal(f.reads(), 2);
  assert.equal(f.sent.length, 2);
  assert.match(f.sent.at(-1).text, /נדרשים 5 ימי קנייה/);
  assert.match(f.sent.at(-1).text, /נשארו 5 ימים כולל היום/);
  assert.match(f.sent.at(-1).text, /₪100\.00/);
  f.move(1440); await f.reopen().scheduled();
  assert.equal(f.reads(), 2);
  assert.equal(f.sent.length, 2);
});

test('month-end alerts can fire again in a new Jerusalem month, not twice in one month', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-31T08:00:00Z'));
  f.balance(20000);
  await f.bot.update(msg('/monthend on')); await f.bot.scheduled();
  assert.match(f.sent.at(-1).text, /₪100\.00 צפויים להישאר/);
  f.move(1440); await f.reopen().scheduled();
  assert.equal(f.sent.filter(m => /כדאי להתחיל/.test(m.text)).length, 1);
  f.move(30 * 1440); await f.reopen().scheduled();
  assert.equal(f.sent.filter(m => /כדאי להתחיל/.test(m.text)).length, 2);
});

test('unknown month-end delivery is not retried after a restart', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-31T08:00:00Z'));
  f.balance(10000);
  await f.bot.update(msg('/monthend on'));
  f.lose();
  await assert.rejects(f.bot.scheduled());
  f.move(15); await f.reopen().scheduled();
  assert.equal(f.sent.filter(m => /כדאי להתחיל/.test(m.text)).length, 1);
  assert.equal(f.reads(), 1);
});

test('month-end-only mode stays silent on failed balance reads and retries with backoff', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-31T08:00:00Z'));
  await f.bot.update(msg('/monthend 75'));
  f.fail(503); await f.bot.scheduled();
  f.move(1); await f.bot.scheduled();
  assert.equal(f.requests.length, 1);
  assert.equal(f.sent.length, 1);
  f.move(14); f.fail(null); f.balance(7500); await f.bot.scheduled();
  assert.equal(f.requests.length, 2);
  assert.match(f.sent.at(-1).text, /₪75\.00/);
});

test('month-end notice joins a daily summary, and turning it off stops its source reads', async t => {
  const f = fixture(t, {}, Date.parse('2026-12-31T10:00:00Z'));
  f.balance(8000);
  await f.bot.update(msg('/monthend on'));
  await f.bot.update(msg('/daily 12:00'));
  await f.bot.scheduled();
  assert.equal(f.reads(), 1);
  assert.equal(f.sent.length, 3);
  assert.match(f.sent.at(-1).text, /יתרת סיבוס: ₪80\.00/);
  assert.match(f.sent.at(-1).text, /כדאי להתחיל/);
  await f.bot.update(msg('/daily off'));
  await f.bot.update(msg('/monthend off'));
  f.move(1440); await f.bot.scheduled();
  assert.equal(f.reads(), 1);
});

test('month-end starts against the Jerusalem day, not the server UTC day', async t => {
  // In summer 06:15 UTC is 09:15 in Israel, so the 10:00 check is not due.
  const f = fixture(t, {}, Date.parse('2027-07-31T06:15:00Z'));
  f.balance(10000); await f.bot.update(msg('/monthend on'));
  await f.bot.scheduled();
  assert.equal(f.reads(), 0);
  f.move(45); await f.bot.scheduled();
  assert.equal(f.reads(), 1);
  assert.match(f.sent.at(-1).text, /כולל היום/);
});

test('manual commands and scheduled reads share a persistent Cubit rate limit', async t => {
  const f = fixture(t);
  f.store.set('settings', {limit: 20000});
  let calls = 0;
  f.bot.source.balance = async () => {
    calls++;
    if (calls === 1) throw new SourceError('rate-limited', baseTime + 15 * 60000);
    return {agorot: 19000, checked: baseTime};
  };
  await f.bot.update(msg('/balance'));
  f.move(1);
  const bot = f.reopen();
  await bot.update(msg('/balance'));
  await bot.scheduled();
  assert.equal(calls, 1);
  assert.match(f.sent.at(-1).text, /ביקש להאט/);
  f.move(14);
  await bot.scheduled();
  assert.equal(calls, 2);
  assert.match(f.sent.at(-1).text, /נמוכה/);
});

test('Cubit refuses a missing or non-string API token before making any request', () => {
  for (const value of [undefined, null, 1234567890123456]) {
    assert.throws(() => new Cubit('http://127.0.0.1', value), {kind: 'invalid-token'});
  }
});
