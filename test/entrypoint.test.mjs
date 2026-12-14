import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const launcher = path.join(root, 'scripts/run-locked.sh');
const cli = path.join(root, 'src/cli.mjs');

function paths(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cibus-entrypoint-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const data = path.join(dir, 'data'), key = path.join(dir, 'state.key');
  return {dir, data, key, env: {...process.env, CIBUS_BOT_DATA: data, CIBUS_BOT_KEY: key}};
}

test('doctor fails before accessing a stored account when its original key is absent', t => {
  const f = paths(t);
  const store = new Store(f.data, f.key);
  store.set('config', {cubitToken: 'synthetic', telegramToken: 'synthetic'});
  store.close();
  const original = readFileSync(f.key);
  const before = readFileSync(path.join(f.data, 'bot.sqlite'));
  unlinkSync(f.key);
  const result = spawnSync(process.execPath, [cli, 'doctor'], {env: f.env, encoding: 'utf8', timeout: 3000});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /original state key is missing/);
  assert(!existsSync(f.key));
  assert.deepEqual(readFileSync(path.join(f.data, 'bot.sqlite')), before);
  writeFileSync(f.key, original, {mode: 0o600});
  const restored = new Store(f.data, f.key);
  try { assert.equal(restored.get('config').cubitToken, 'synthetic'); }
  finally { restored.close(); }
});

test('store rejects an invalid key file even before creating a database', t => {
  const f = paths(t);
  writeFileSync(f.key, 'broken', {mode: 0o600});
  assert.throws(() => new Store(f.data, f.key), /Invalid state key/);
  assert(!existsSync(path.join(f.data, 'bot.sqlite')));
});

test('setup, doctor, and run share one nonblocking lock through their launcher', {
  skip: process.platform !== 'linux' || spawnSync('flock', ['--version']).status !== 0
}, t => {
  const f = paths(t);
  const shim = path.join(f.dir, 'test-node');
  writeFileSync(shim, '#!/bin/sh\nprintf "%s\\n" "$2"\n');
  chmodSync(shim, 0o700);
  const env = {...f.env, CIBUS_BOT_NODE: shim};
  // Uncontended, the launcher reaches the intended command; no fake network or live account.
  for (const command of ['setup', 'doctor', 'run']) {
    const result = spawnSync('sh', [launcher, command], {env, encoding: 'utf8', timeout: 3000});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), command);
  }
  const lock = path.join(f.data, 'run.lock');
  for (const command of ['setup', 'doctor', 'run']) {
    const blocked = spawnSync('flock', ['--nonblock', '--no-fork', lock, 'sh', launcher, command],
      {env, encoding: 'utf8', timeout: 3000});
    assert.equal(blocked.status, 73);
    assert.equal(blocked.stdout, '');
  }
});
