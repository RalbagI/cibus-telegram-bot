import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { StateKeyError, Store } from './store.mjs';
import { Cubit, normalizeBase } from './cubit.mjs';
import { Telegram } from './telegram.mjs';
import { Bot } from './bot.mjs';

process.umask(0o077);
const data = path.resolve(process.env.CIBUS_BOT_DATA ?? path.join(os.homedir(), '.local/share/cibus-telegram-bot'));
const key = path.resolve(process.env.CIBUS_BOT_KEY ?? path.join(os.homedir(), '.config/cibus-telegram-bot/state.key'));

async function prompt(fields) {
  if (!process.stdin.isTTY) throw Error('Setup needs a private interactive terminal');
  let hidden = false;
  const output = new Writable({write(chunk, _, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  }});
  const rl = createInterface({input: process.stdin, output, terminal: true});
  try {
    const result = [];
    for (const [label, secret] of fields) {
      hidden = secret;
      if (secret) process.stdout.write(label);
      result.push((await rl.question(secret ? '' : label)).trim());
      if (secret) process.stdout.write('\n');
    }
    return result;
  } finally { rl.close(); }
}

async function setup(store) {
  const old = store.get('config');
  const [address, cubitToken, telegramToken] = await prompt([
    ['Cubit address [http://127.0.0.1:8080]: ', false],
    ['Cubit service token (hidden): ', true],
    ['Dedicated Telegram bot token (hidden): ', true]
  ]);
  const source = new Cubit(normalizeBase(address || 'http://127.0.0.1:8080'), cubitToken);
  const telegram = new Telegram(telegramToken);
  const identity = await telegram.call('getMe');
  const hook = await telegram.call('getWebhookInfo');
  if (!identity?.is_bot || !Number.isSafeInteger(identity.id) || !/^[\w]{5,64}$/.test(identity.username ?? '') || hook?.url) {
    throw Error('Dedicated long-polling bot required');
  }
  if (old && (old.botId !== identity.id || old.base !== source.base)) throw Error('Use separate state for a different bot or source');
  const state = await source.status();
  const pairCode = old?.owner ? null : randomBytes(12).toString('hex');
  if (!pairCode && !old.owner) throw Error('Pairing not available');
  store.set('config', {base: source.base, cubitToken, telegramToken, botId: identity.id,
    owner: old?.owner ?? null, pairCode, pairExpires: pairCode ? Date.now() + 600_000 : 0});
  console.log('Cubit status: ' + state + '. No sign-in or payment was initiated.');
  console.log(pairCode ? 'Send /start ' + pairCode + ' to @' + identity.username +
    ' in a private chat within 10 minutes (after starting the service).' : 'Existing private pairing preserved.');
}

async function run(store, source, telegram) {
  const bot = new Bot(store, source, telegram);
  const stop = new AbortController();
  const requestStop = () => stop.abort();
  let lastScheduledMinute = -1, lastLog = 0;
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, requestStop);
  while (!stop.signal.aborted) {
    // Check at the first polling turn in each wall minute, not 60 seconds after
    // the last long-poll completion. This avoids accumulating polling drift.
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== lastScheduledMinute) {
      lastScheduledMinute = minute;
      await bot.scheduled().catch(() => {});
    }
    if (stop.signal.aborted) break;
    try {
      const cursor = store.get('cursor');
      const offset = cursor && Date.now() - cursor.received < 6 * 86400000 ? cursor.offset : 0;
      let next = offset;
      const updates = await telegram.updates(offset, stop.signal);
      if (!Array.isArray(updates)) throw Error('Invalid update feed');
      for (const u of updates) {
        if (stop.signal.aborted) break;
        if (!Number.isSafeInteger(u.update_id) || u.update_id < next) continue;
        next = u.update_id + 1;
        store.set('cursor', {offset: next, received: Date.now()});
        await bot.update(u).catch(() => {}); // Delivery can be uncertain; never replay this command.
      }
    } catch {
      if (stop.signal.aborted) break;
      if (Date.now() - lastLog > 60000) {
        console.error('Telegram polling unavailable; will retry.');
        lastLog = Date.now();
      }
      await sleep(5000, undefined, {signal: stop.signal}).catch(() => {});
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.removeListener(signal, requestStop);
}

async function main() {
  if (key === data || key.startsWith(data + path.sep)) throw Error('Put the encryption key outside the state directory');
  mkdirSync(data, {recursive: true, mode: 0o700});
  const store = new Store(data, key);
  try {
    const cmd = process.argv[2];
    if (cmd === 'setup') return await setup(store);
    const cfg = store.get('config');
    if (!cfg) throw Error('Run setup first');
    const source = new Cubit(cfg.base, cfg.cubitToken);
    const telegram = new Telegram(cfg.telegramToken);
    if (cmd === 'doctor') {
      const identity = await telegram.call('getMe');
      if (identity?.id !== cfg.botId) throw Error('Unexpected Telegram bot');
      const state = await source.status();
      if (state === 'AUTHENTICATED') {
        await source.balance();
        console.log('Telegram bot identity and a fresh Cubit balance verified. No message sent.');
      } else {
        console.log('Telegram bot identity verified. Cubit is not signed in; no balance verified.');
        process.exitCode = 2;
      }
      return;
    }
    if (cmd === 'run') return await run(store, source, telegram);
    throw Error('Unknown command');
  } finally { store.close(); }
}
main().catch(e => {
  console.error(e instanceof StateKeyError ? e.message :
    'Command failed. Check the local setup, API token, account access and Telegram bot configuration.');
  process.exitCode = 1;
});
