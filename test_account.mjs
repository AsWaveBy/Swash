// Sign-in by emailed code, run against real SQLite. No network and no real mail.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.js';

let now = Date.UTC(2027, 0, 15, 12);
Date.now = () => now;
const MINUTE = 60000;
const DAY = 86400000;

function site(vars = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./migrations/0001_accounts.sql', import.meta.url), 'utf8'));
  // D1 returns null when a statement yields no row.
  const prepare = (sql, args = []) => ({
    bind: (...values) => prepare(sql, values),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args)
  });
  const DB = { prepare: sql => prepare(sql), batch: async list => { for (const item of list) await item.run(); } };
  const mail = [];
  const env = { DB, ACCOUNTS: 'on', ACCOUNT_SECRET: 'x'.repeat(32), EMAIL: { send: async item => {
    if (env.mailDown) throw Object.assign(new Error(), { code: 'E_DELIVERY_FAILED' });
    mail.push(item);
  } }, ...vars };
  const call = async (path, body, { ip = '203.0.113.9', cookie = '', origin = 'https://swash.test', method } = {}) => {
    const headers = { 'cf-connecting-ip': ip, cookie };
    if (body) Object.assign(headers, { origin, 'content-type': 'application/json' });
    const response = await worker.fetch(new Request('https://swash.test/api/account' + path, {
      method: method ?? (body ? 'POST' : 'GET'), headers, body: body && JSON.stringify(body)
    }), env);
    return { status: response.status, set: response.headers.get('set-cookie'), ...await response.json() };
  };
  const latest = () => mail.at(-1).text.match(/\d{6}/)[0];
  const signIn = async (email, options) => {
    now += 2 * MINUTE;
    assert.equal((await call('/code', { email, language: 'en' }, options)).sent, true);
    const result = await call('/verify', { email, code: latest() }, options);
    assert.equal(result.email, email.toLowerCase());
    return result.set.split(';')[0];
  };
  return { db, env, mail, call, latest, signIn };
}

// A whole visit: code, sign in, stay signed in, sign out.
{
  const { db, mail, call, latest } = site();
  assert.deepEqual((await call('/code', { email: ' Ann@Example.com ', language: 'zh' })).sent, true);
  assert.equal(mail[0].to, 'ann@example.com');
  assert.match(mail[0].subject, /登录验证码/);
  assert.ok(!mail[0].html.includes('<a '), 'no links, so nobody learns to click them');
  const code = latest();
  const stored = JSON.stringify(db.prepare('SELECT * FROM codes').all());
  assert.ok(!stored.includes(code), 'codes are stored only as hashes');
  const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  assert.equal((await call('/verify', { email: 'ann@example.com', code: wrong })).code, 'wrong_code');
  const done = await call('/verify', { email: 'ann@example.com', code: code.slice(0, 3) + ' ' + code.slice(3) });
  assert.equal(done.email, 'ann@example.com');
  assert.match(done.set, /^__Host-swash-session=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000$/);
  const cookie = done.set.split(';')[0];
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes(cookie.split('=')[1]), 'tokens are stored only as hashes');
  assert.equal((await call('/verify', { email: 'ann@example.com', code })).code, 'code_expired', 'a code works once');
  assert.equal((await call('', null, { cookie })).email, 'ann@example.com');
  assert.equal((await call('', null)).email, null);
  now += 90 * DAY;
  assert.equal((await call('', null, { cookie })).email, null, 'sessions end after 90 days');
}

// Guessing: five tries per code, and codes last ten minutes.
{
  const { call, latest } = site();
  await call('/code', { email: 'ann@example.com' });
  const code = latest();
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await call('/verify', { email: 'ann@example.com', code: wrong })).code, 'wrong_code');
  assert.equal((await call('/verify', { email: 'ann@example.com', code })).code, 'code_expired');
  now += 2 * MINUTE;
  await call('/code', { email: 'ann@example.com' });
  now += 10 * MINUTE;
  assert.equal((await call('/verify', { email: 'ann@example.com', code: latest() })).code, 'code_expired');
  assert.equal((await call('/verify', { email: 'bob@example.com', code: '123456' })).code, 'code_expired', 'no hint about who has an account');
}

// Guesses without a live code cannot lock an address out. Fifty against live codes end the day.
{
  const { call, latest, signIn } = site();
  for (let i = 0; i < 58; i++) await call('/verify', { email: 'ann@example.com', code: '123456' }, { ip: '198.51.100.1' });
  await signIn('ann@example.com');
  let last;
  for (let i = 0; i < 11; i++) {
    now += 15 * MINUTE;
    await call('/code', { email: 'ann@example.com' }, { ip: '203.0.113.' + i });
    const wrong = latest() === '000000' ? '000001' : '000000';
    for (let n = 0; n < 5; n++) last = await call('/verify', { email: 'ann@example.com', code: wrong }, { ip: '203.0.113.' + i });
  }
  assert.equal(last.code, 'email_limit');
  now += DAY;
  await signIn('ann@example.com');
}

// Mail bombing: a minute between codes, five an hour for an address, twenty a day for a network.
{
  const { mail, call } = site();
  const both = await Promise.all([1, 2, 3].map(() => call('/code', { email: 'ann@example.com' })));
  assert.equal(both.filter(item => item.sent).length, 1, 'parallel requests send one email');
  for (let i = 0; i < 6; i++) { now += MINUTE; await call('/code', { email: 'ann@example.com' }, { ip: '198.51.100.' + i }); }
  assert.equal(mail.length, 5);
  now += 60 * MINUTE;
  assert.equal((await call('/code', { email: 'ann@example.com' }, { ip: '198.51.100.99' })).sent, true);
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await call('/code', { email: `user${i}@example.com` }, { ip: '2001:db8:1:2::' + i.toString(16) })).code);
  assert.equal(codes.filter(code => code === 'ip_limit').length, 1);
}

// A failed delivery leaves no usable code behind.
{
  const { env, db, call } = site();
  env.mailDown = true;
  assert.deepEqual([(await call('/code', { email: 'ann@example.com' })).code, db.prepare('SELECT expires_at FROM codes').get().expires_at], ['mail_failed', 0]);
}

// Signing out here, everywhere, and deleting the account.
{
  const { db, call, signIn } = site();
  const first = await signIn('ann@example.com');
  const second = await signIn('Ann@example.com', { ip: '198.51.100.1' });
  const bob = await signIn('bob@example.com', { ip: '198.51.100.2' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 2, 'one account per address');
  assert.match((await call('/signout', {}, { cookie: first })).set, /Max-Age=0$/);
  assert.equal((await call('', null, { cookie: first })).email, null);
  assert.equal((await call('', null, { cookie: second })).email, 'ann@example.com');
  const third = await signIn('ann@example.com', { ip: '198.51.100.3' });
  await call('/signout', { everywhere: true }, { cookie: third });
  assert.equal((await call('', null, { cookie: second })).email, null);
  assert.equal((await call('', null, { cookie: bob })).email, 'bob@example.com');
  assert.equal((await call('/delete', { email: 'ann@example.com' }, { cookie: bob })).code, 'email_mismatch');
  assert.equal((await call('/delete', { email: 'BOB@example.com' }, { cookie: bob })).status, 200);
  assert.ok(!JSON.stringify(['users', 'sessions', 'codes'].map(name => db.prepare('SELECT * FROM ' + name).all())).includes('bob@'));
  assert.equal((await call('/signout', {}, { cookie: bob })).status, 401);
}

// Requests from other sites, odd input, and the private-testing switch.
{
  const { call } = site();
  assert.equal((await call('/code', { email: 'ann@example.com' }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('/code', null, { method: 'GET' })).status, 405);
  assert.equal((await call('/nope', {})).status, 404);
  for (const email of ['', 'ann', 'ann@localhost', 'a b@example.com', 'ann@example.com\nbcc: x@example.com', 'ann@example..com', 7, 'x'.repeat(65) + '@example.com']) {
    assert.equal((await call('/code', { email })).code, 'invalid_email', String(email));
  }
  assert.equal((await call('/code', { email: 'a'.repeat(1100) })).status, 400);
  const closed = site({ ACCOUNTS: 'testers', ACCOUNT_TESTERS: 'ann@example.com, me@example.com' });
  assert.equal((await closed.call('/code', { email: 'eve@example.com' })).code, 'closed');
  const cookie = await closed.signIn('me@example.com');
  assert.deepEqual([(await closed.call('', null, { cookie })).email, (await closed.call('', null)).open], ['me@example.com', false]);
  for (const vars of [{ ACCOUNTS: undefined }, { ACCOUNTS: 'yes' }, { ACCOUNT_SECRET: 'short' }, { DB: undefined }]) {
    const off = site(vars);
    assert.equal((await off.call('/code', { email: 'ann@example.com' })).status, 503);
    assert.deepEqual([(await off.call('', null)).open, (await off.call('', null)).email], [false, null]);
  }
}
console.log('Accounts: ok');
