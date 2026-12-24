// Paid reviews: splitting, the credit ledger and the background job. Real SQLite, no network, no model calls.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { balance, reserve, settle } from './credits.js';
import { split } from './fullreview.js';
import { paidProvider } from './providers.js';
import { creditsFor, inputError, wordCount } from './public/limits.js';
import { validIssues } from './public/essay.js';
import { memoryD1 } from './test_d1.mjs';
import worker, { PaidReview } from './worker.js';

const MINUTE = 60000;
const DAY = 86400000;
let now = Date.UTC(2027, 0, 15, 12);
Date.now = () => now;

// ---- Splitting keeps every character and stays within what a saved review can hold.
const sentence = 'She go to school by bus every day. ';
for (const text of [
  'Hello.', sentence.repeat(90), sentence.repeat(120), sentence.repeat(375), 'word '.repeat(3000),
  Array.from({ length: 7 }, () => sentence.repeat(53).trim()).join('\n\n'), 'One, "two." ' + 'three four '.repeat(1400), 'a-b\n'.repeat(3000)
]) {
  const parts = split(text);
  const words = wordCount(text);
  assert.ok(parts.length <= Math.max(1, Math.ceil(words / 750)) && parts.length <= 4, `${words} words in ${parts.length} parts`);
  assert.equal(parts.map(part => part.text).join(''), text);
  assert.ok(parts.every(part => text.startsWith(part.text, part.start) && wordCount(part.text) <= 1130), 'no part is far too long');
  assert.equal(parts.reduce((sum, part) => sum + wordCount(part.text), 0), words, 'no word is cut in two');
}
assert.ok(split(Array.from({ length: 12 }, () => sentence.repeat(25).trim()).join('\n\n')).slice(1).every(part => part.text.startsWith('\n\n')), 'cuts fall between paragraphs');
assert.deepEqual([creditsFor(1500), creditsFor(1501), inputError('word '.repeat(3000), 3000, 36000), inputError('word '.repeat(3001), 3000, 36000), inputError('word '.repeat(501))], [1, 2, null, 'too_long', 'too_long']);

// ---- The paid key only ever goes with the paid address.
{
  const free = { REVIEW_ENABLED: 'true', REVIEW_PROVIDER: 'openai-compatible', REVIEW_API_URL: 'https://free.invalid/v1', REVIEW_API_KEY: 'free', REVIEW_MODEL: 'm', REVIEW_REASONING: 'low' };
  const sent = async env => {
    let seen;
    globalThis.fetch = async (url, init) => { seen = [url, init.headers.authorization, JSON.parse(init.body).model]; return Response.json({}); };
    await paidProvider(env)([], undefined);
    return seen;
  };
  assert.deepEqual(await sent(free), ['https://free.invalid/v1/responses', 'Bearer free', 'm']);
  assert.deepEqual(await sent({ ...free, PAID_REVIEW_API_URL: 'https://paid.invalid/v1', PAID_REVIEW_API_KEY: 'paid', PAID_REVIEW_MODEL: 'p' }), ['https://paid.invalid/v1/responses', 'Bearer paid', 'p']);
  assert.equal(paidProvider({ ...free, PAID_REVIEW_API_KEY: 'paid' }), null);
  assert.equal(paidProvider({ ...free, PAID_REVIEW_API_URL: 'https://paid.invalid/v1' }), null);
  assert.equal(paidProvider({ ...free, REVIEW_ENABLED: 'false' }), null);
}

// ---- The whole path: request, background job, result.
function site({ grants = [], reply } = {}) {
  const { db, DB } = memoryD1();
  const env = { DB, EMAIL: {}, ACCOUNTS: 'on', ACCOUNT_SECRET: 'x'.repeat(32), REVIEW_ENABLED: 'true', REVIEW_PROVIDER: 'openai-compatible',
    REVIEW_API_URL: 'https://service.invalid/v1', REVIEW_API_KEY: 'k', REVIEW_MODEL: 'm', REVIEW_REASONING: 'low' };
  const token = 'a'.repeat(64);
  db.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run('ann', 'ann@example.com', now);
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), 'ann', now, now + 90 * DAY);
  const grant = ([id, kind, credits, from = 0, until = 30]) => db.prepare('INSERT INTO grants (id, user_id, kind, source, credits, starts_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'ann', kind, id, credits, now + from * DAY, now + until * DAY);
  grants.forEach(grant);

  const data = new Map();
  let alarm = null;
  const storage = { kv: { get: key => structuredClone(data.get(key)), put: (key, value) => data.set(key, structuredClone(value)), delete: key => data.delete(key) },
    setAlarm: async at => { alarm = at; }, deleteAlarm: async () => { alarm = null; } };
  let object = new PaidReview({ storage }, env);
  env.PAID = { getByName: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }) };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const [system, user] = JSON.parse(init.body).input.map(item => item.content);
    const overview = system.includes('"notes"');
    calls.push({ system, text: user, overview });
    const custom = await reply?.({ system, text: user, overview, n: calls.length });
    if (custom instanceof Response) return custom;
    const quote = user.match(/She go/)?.[0];
    const answer = custom ?? (overview ? { notes: [{ area: 'structure', message: 'Paragraph 1 needs a clear point.' }], complete: true }
      : { issues: quote ? [{ quote, replacement: 'She goes', severity: 'error', message: 'Use “goes” after “she”.', occurrence: 1 }] : [], complete: true });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] });
  };
  const call = async (method, path, body, headers = {}) => {
    const response = await worker.fetch(new Request('https://swash.test' + path, { method,
      headers: { cookie: '__Host-swash-session=' + token, origin: 'https://swash.test', 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) }), env);
    return { status: response.status, ...await response.json() };
  };
  return {
    db, env, data, calls, grant, call,
    submit: (text = sentence.repeat(20), extra = {}) => call('POST', '/api/reviews', { text, scene: 'general', level: 'intermediate', explanation: 'en', essay: 'essay-1', ...extra }),
    poll: () => call('GET', '/api/reviews'),
    ack: id => call('DELETE', '/api/reviews', { id }),
    ring: async () => { if (alarm === null || alarm > now) return false; alarm = null; await object.alarm(); return true; },
    // Cloudflare runs an interrupted alarm again on a fresh instance.
    rerun: () => { object = new PaidReview({ storage }, env); return object.alarm(); },
    left: async () => (await balance(env, 'ann')).map(item => item.left)
  };
}

// A 3,000-word draft: two credits, four parts plus one pass over the whole, real progress, exact positions.
{
  const { submit, poll, ring, left, calls, ack, data, call } = site({ grants: [['p1', 'pro', 40]] });
  const text = sentence.repeat(370);
  const started = await submit(text);
  assert.deepEqual([started.status, started.state, started.done, started.total], [202, 'running', 0, 5]);
  assert.deepEqual(await left(), [38], 'credits are held from the start');
  assert.deepEqual((await poll()).state, 'running');
  await ring();
  const result = await poll();
  assert.equal(result.state, 'done');
  assert.deepEqual([result.essay, result.text === text, result.issues.length, result.overview], ['essay-1', true, 4, [{ area: 'structure', message: 'Paragraph 1 needs a clear point.' }]]);
  assert.ok(validIssues(text, result.issues) && new Set(result.issues.map(issue => issue.start)).size === 4);
  assert.equal(calls.length, 5);
  assert.equal(calls.filter(item => /part \d of 4/.test(item.system)).length, 4);
  assert.deepEqual(await left(), [38]);
  assert.deepEqual((await call('GET', '/api/account')).credits, [{ kind: 'pro', total: 40, left: 38, until: now + 30 * DAY }]);
  await ack('someone-else');
  assert.ok(data.size, 'only the matching page can clear a result');
  await ack(result.id);
  assert.deepEqual([(await poll()).state, data.size], ['none', 0], 'nothing of the draft stays behind');
}

// Clicking twice, or on two devices, starts one review and holds one credit.
{
  const { submit, left, ring } = site({ grants: [['p1', 'pro', 40]] });
  const both = await Promise.all([submit(), submit(), submit()]);
  assert.deepEqual(both.map(item => item.code ?? 'ok').sort(), ['busy', 'busy', 'ok']);
  assert.deepEqual(await left(), [39]);
  await ring();
  assert.equal((await submit()).status, 202, 'the next one can start');
}

// Monthly credits go first, then the pack that ends soonest. Two credits may come from two places.
{
  const { env, left, submit, grant, ring } = site({ grants: [['late', 'pack', 5, 0, 300], ['soon', 'pack', 1, 0, 20], ['month', 'pro', 1], ['old', 'pack', 9, -400, -1], ['next', 'pro', 9, 5, 35]] });
  assert.deepEqual(await left(), [1, 1, 5], 'expired and future credits do not count');
  assert.deepEqual(await reserve(env, 'ann', { id: 'r1', words: 2000, credits: 2 }), {});
  assert.deepEqual(await left(), [0, 0, 5]);
  assert.equal(await settle(env, 'r1'), true);
  assert.equal(await settle(env, 'r1', 'unavailable'), false, 'a finished review cannot be refunded by a late failure');
  assert.deepEqual(await left(), [0, 0, 5]);
  const poor = site({ grants: [['one', 'pack', 1]] });
  assert.deepEqual([(await poor.submit(sentence.repeat(200))).status, (await poor.submit(sentence.repeat(200))).code, await poor.left()], [402, 'no_credits', [1]]);
  assert.equal((await poor.submit()).status, 202, 'one credit still covers a short draft');
  assert.equal((await site().submit()).code, 'no_credits');
}

// A failure returns the credits, says why, and deletes the draft. One retry per part is included.
for (const [reply, code, count] of [
  [() => new Response('{}', { status: 500 }), 'unavailable', 4],
  [({ overview }) => overview ? { notes: 'no' } : undefined, 'invalid_result', 3],
  [() => Response.json({ code: 'USAGE_LIMIT_EXCEEDED' }, { status: 429 }), 'site_limit', 2]
]) {
  const { submit, ring, poll, left, data, calls, db } = site({ grants: [['p1', 'pro', 40]], reply });
  await submit();
  await ring();
  const result = await poll();
  assert.deepEqual([result.state, result.code, await left()], ['failed', code, [40]]);
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(calls.length, count);
  assert.ok(!JSON.stringify([...data]).includes('school'));
  assert.deepEqual({ ...db.prepare('SELECT state, code FROM reviews').get() }, { state: 'returned', code });
}
{
  let failed = false;
  const { submit, ring, poll } = site({ grants: [['p1', 'pro', 40]], reply: ({ overview }) => { if (overview || failed) return; failed = true; return { issues: 'broken' }; } });
  await submit();
  await ring();
  assert.equal((await poll()).state, 'done', 'one bad answer is tried again');
}

// A weak item is dropped, not the whole review. Chinese explanations stay Chinese.
{
  const good = { quote: 'She go', replacement: 'She goes', severity: 'error', kind: 'other', rule: '主语是第三人称单数时，动词要加词尾。', reason: '这里的主语是 she。', occurrence: 1 };
  const { submit, ring, poll } = site({ grants: [['p1', 'pro', 40]], reply: ({ overview }) => overview
    ? { notes: [{ area: 'tone', message: '第 1 段语气比较随意。' }, { area: 'tone', message: 'English only.' }, { area: 'grade', message: '满分。' }], complete: true }
    : { issues: [good, { ...good, quote: 'bus', replacement: 'the bus', rule: 'no Chinese here' }], complete: true } });
  await submit(sentence, { explanation: 'zh' });
  await ring();
  const result = await poll();
  assert.deepEqual([result.issues.map(issue => issue.quote), result.overview], [['She go'], [{ area: 'tone', message: '第 1 段语气比较随意。' }]]);
}

// A restart in the middle repeats only what is missing. Endless restarts end in a refund.
{
  let hang = true;
  const { submit, ring, rerun, poll, calls, left } = site({ grants: [['p1', 'pro', 40]], reply: ({ overview }) => overview && hang ? new Promise(() => {}) : undefined });
  await submit(sentence.repeat(200));
  ring();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual([(await poll()).done, (await poll()).total], [3, 4]);
  hang = false;
  const before = calls.length;
  await rerun();
  assert.deepEqual([(await poll()).state, calls.length - before, await left()], ['done', 1, [38]]);

  const stuck = site({ grants: [['p1', 'pro', 40]], reply: () => new Promise(() => {}) });
  await stuck.submit();
  stuck.ring();
  for (let i = 0; i < 2; i++) { stuck.rerun(); await new Promise(resolve => setTimeout(resolve, 5)); }
  await stuck.rerun();
  assert.deepEqual([(await stuck.poll()).code, await stuck.left()], ['unavailable', [40]]);
}

// The database is down when a review ends: it is recorded on the next try, and never lost or charged twice.
{
  const { submit, ring, rerun, poll, left, env, calls } = site({ grants: [['p1', 'pro', 40]] });
  await submit();
  const { batch } = env.DB;
  env.DB.batch = async () => { throw new Error('down'); };
  await assert.rejects(ring());
  assert.equal((await poll()).state, 'running');
  env.DB.batch = batch;
  const before = calls.length;
  await rerun();
  assert.deepEqual([(await poll()).state, await left(), calls.length], ['done', [39], before]);
}

// A review that vanished gives its credits back after 15 minutes and stops blocking the next one.
{
  const { submit, poll, left, db } = site({ grants: [['p1', 'pro', 40]] });
  await submit();
  now += 14 * MINUTE;
  assert.equal((await submit()).code, 'busy');
  now += MINUTE;
  assert.deepEqual([(await poll()).code, await left()], ['timeout', [40]]);
  assert.equal((await submit()).status, 202);
  assert.equal(db.prepare("SELECT count(*) AS n FROM reviews WHERE state = 'returned'").get().n, 1);
}

// An unread result waits an hour, then goes. Deleting the account removes everything at once.
{
  const { submit, ring, poll, data, call, db } = site({ grants: [['p1', 'pro', 40]] });
  await submit();
  await ring();
  now += 59 * MINUTE;
  assert.deepEqual([await ring(), (await poll()).state], [false, 'done']);
  now += MINUTE;
  await ring();
  assert.deepEqual([(await poll()).state, data.size], ['none', 0]);
  await submit();
  assert.equal((await call('POST', '/api/account/delete', { email: 'ann@example.com' })).status, 200);
  assert.equal(await ring(), false);
  assert.deepEqual([data.size, ...['users', 'grants', 'reviews', 'spends'].map(name => db.prepare(`SELECT count(*) AS n FROM ${name}`).get().n)], [0, 0, 0, 0, 0]);
}

// Who may call it, and with what.
{
  const { call, submit, env, left, ring, ack, poll } = site({ grants: [['p1', 'pro', 40], ['p2', 'pack', 400]] });
  assert.equal((await call('GET', '/api/reviews', null, { cookie: '' })).status, 401);
  assert.equal((await call('POST', '/api/reviews', { text: 'Hi' }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('PUT', '/api/reviews', {})).status, 405);
  assert.equal((await call('GET', '/api/reviews/x')).status, 404);
  for (const [text, extra, code] of [['', {}, 'empty'], ['word '.repeat(3001), {}, 'too_long'], ['a'.repeat(36001), {}, 'too_large'], ['Hi.', { scene: 'x' }, 'invalid'],
    ['Hi.', { essay: '../x' }, 'invalid'], ['Hi.', { explanation: undefined }, 'invalid'], ['Hi.', { credits: 0 }, 'invalid']]) assert.equal((await submit(text, extra)).code, code, code);
  env.REVIEW_ENABLED = 'false';
  assert.equal((await submit()).code, 'paused');
  env.REVIEW_ENABLED = 'true';
  assert.deepEqual(await left(), [40, 400], 'refused requests cost nothing');
  for (let i = 0; i < 60; i++) { assert.equal((await submit()).status, 202); await ring(); await ack((await poll()).id); }
  assert.equal((await submit()).code, 'daily_limit');
}

console.log('Paid reviews: ok');
process.exit(); // Requests left hanging on purpose still hold a timer.
