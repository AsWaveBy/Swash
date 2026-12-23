// The public beta's limits, run against an in-memory Durable Object. No network and no model calls.
import assert from 'node:assert/strict';
import worker, { ReviewQuota, network } from './worker.js';

const DAY = 86400000;
const realNow = Date.now;
const start = Date.UTC(2027, 0, 15, 12);
let now = start;
Date.now = () => now;
let upstream = 0;
let reply = () => Response.json({ error: { message: 'down' } }, { status: 500 });
globalThis.fetch = async () => { upstream++; return reply(); };

function site(vars = {}) {
  const data = new Map();
  const storage = {
    kv: { get: key => structuredClone(data.get(key)), put: (key, value) => data.set(key, structuredClone(value)), delete: key => data.delete(key) },
    transactionSync: run => run(), setAlarm: async () => {}, sync: async () => {}
  };
  const env = { REVIEW_ENABLED: 'true', REVIEW_PROVIDER: 'openai-compatible', REVIEW_API_URL: 'https://relay.invalid/v1/responses',
    REVIEW_API_KEY: 'test', REVIEW_MODEL: 'test', REVIEW_REASONING: 'low', ...vars };
  const quota = new ReviewQuota({ storage }, env);
  env.QUOTA = { getByName: () => ({ fetch: (url, init) => quota.fetch(new Request(url, init)) }) };
  const post = async (ip, id = crypto.randomUUID()) => {
    const response = await worker.fetch(new Request('https://swash.test/api/review', {
      method: 'POST', body: JSON.stringify({ text: 'I didn\'t wrote it.', scene: 'general', level: 'beginner', explanation: 'en' }),
      headers: { origin: 'https://swash.test', 'content-type': 'application/json', cookie: '__Host-swash=' + id, 'cf-connecting-ip': ip }
    }), env);
    return { status: response.status, ...await response.json() };
  };
  return { data, quota, post, env };
}

// Addresses: a whole IPv6 /64 counts once, however it is written.
assert.equal(network('203.0.113.9'), '203.0.113.9');
assert.equal(network('2001:db8:1:2:aaaa::1'), network('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
assert.notEqual(network('2001:db8:1:2::1'), network('2001:db8:1:3::1'));
assert.equal(network('2001:db8::1'), '2001:db8:0:0');
assert.equal(network(null), 'unknown');

// New cookies do not get around the network limit, and other networks are unaffected.
{
  const { data, quota, post } = site();
  for (let i = 0; i < 30; i++) {
    now += 6000;
    const result = await post('203.0.113.9');
    assert.notEqual(result.code, 'ip_limit', 'attempt ' + (i + 1));
    assert.notEqual(result.code, 'invalid');
  }
  assert.equal(upstream, 30);
  now += 6000;
  const blocked = await post('203.0.113.9');
  assert.deepEqual([blocked.status, blocked.code, blocked.remaining], [429, 'ip_limit', 1]);
  assert.equal(upstream, 30, 'a blocked request must not reach the model');
  assert.ok(blocked.siteRemaining <= 50, 'clients up to 1.4.4 reject larger values');
  assert.notEqual((await post('198.51.100.7')).code, 'ip_limit');
  const stored = JSON.stringify(data.get('usage'));
  assert.ok(!stored.includes('203.0.113.9') && !stored.includes('198.51.100.7'), 'raw addresses are never stored');
  assert.ok(!stored.includes('wrote'), 'text is never stored');
  const { salt } = data.get('usage');
  now = Math.ceil(now / DAY) * DAY + 1;
  quota.alarm();
  assert.equal(data.size, 0, 'the record is deleted after the UTC day');
  assert.notEqual((await post('203.0.113.9')).code, 'ip_limit');
  assert.notEqual(data.get('usage').salt, salt);
}

// The site-wide minute limit and the internal ceiling both stop before the model.
{
  now = start; upstream = 0;
  const { post } = site();
  for (let i = 0; i < 60; i++) assert.notEqual((await post('10.0.0.' + i)).code, 'slow_down');
  assert.equal((await post('10.0.1.1')).code, 'slow_down');
  assert.equal(upstream, 60);
}
{
  now = start; upstream = 0;
  const { post } = site({ DAILY_CALL_CEILING: '3' });
  const left = [];
  for (let i = 0; i < 4; i++) { now += 6000; left.push(await post('10.0.0.' + i)); }
  assert.deepEqual(left.map(item => item.siteRemaining), [2, 1, 0, 0]);
  assert.equal(left[3].code, 'site_limit');
  assert.equal(upstream, 3);
}

// A record written by 1.4.4 earlier the same day keeps working after an update.
{
  now = start; upstream = 0;
  const { data, post } = site();
  data.set('usage', { reset: start + DAY / 2, calls: 50, browsers: {}, recent: [], budgetReset: null });
  assert.notEqual((await post('203.0.113.9')).code, 'site_limit');
  assert.equal(data.get('usage').calls, 51);
}

// One successful review per browser per day.
{
  now = start;
  const { data, post } = site();
  const id = crypto.randomUUID();
  await post('203.0.113.9', id);
  const day = data.get('usage');
  day.browsers[id].success = true;
  data.set('usage', day);
  now += 6000;
  assert.equal((await post('203.0.113.9', id)).code, 'browser_limit');
}
Date.now = realNow;
console.log('Quota limits: ok');
