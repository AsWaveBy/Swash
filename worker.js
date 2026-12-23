import { DAILY_CALLS, MAX_BYTES, inputError } from './public/limits.js';
import { validPreferences } from './public/scenes.js';
import { reviewProvider } from './providers.js';
import { review } from './review.js';

const DAY = 86400000;
const COOKIE = '__Host-swash';
const HEADER = 'x-swash-browser';
const IP_HEADER = 'x-swash-ip';
const IP_CALLS = 30;
const MINUTE_CALLS = 60;
const BODY_LIMIT = MAX_BYTES * 2 + 128;
const nextDay = now => (Math.floor(now / DAY) + 1) * DAY;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

async function readDraft(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
      || !request.body || request.headers.has('content-encoding')) return { code: 'invalid' };
  if (Number(request.headers.get('content-length')) > BODY_LIMIT) return { code: 'too_large' };
  const reader = request.body.getReader();
  const bytes = new Uint8Array(BODY_LIMIT);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > BODY_LIMIT) {
        await reader.cancel();
        return { code: 'too_large' };
      }
      bytes.set(value, length);
      length += value.length;
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    if (!data || typeof data.text !== 'string' || !validPreferences(data)
      || (data.explanation !== undefined && !['zh', 'en'].includes(data.explanation))
      || Object.keys(data).some(key => !['text', 'scene', 'level', 'explanation'].includes(key))) return { code: 'invalid' };
    return { ...data, code: inputError(data.text) };
  } catch {
    return { code: 'invalid' };
  }
}

// An internal safety stop for our own costs, not an allowance shown to visitors.
function dailyCeiling(env) {
  const value = Number(env.DAILY_CALL_CEILING ?? 1000);
  return Number.isInteger(value) && value > 0 && value <= 2000 ? value : 1000;
}

// One home or phone usually holds a whole IPv6 /64, so count it as one network.
export function network(ip) {
  if (!ip?.includes(':')) return ip || 'unknown';
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::')
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':');
}

function snapshot(day, id, ceiling) {
  return {
    enabled: day.stop !== 'paused',
    remaining: day.browsers[id]?.success ? 0 : 1,
    // Clients up to 1.4.4 reject anything above DAILY_CALLS, so never report more.
    siteRemaining: day.stop || day.budgetReset ? 0 : Math.max(0, Math.min(DAILY_CALLS, ceiling - day.calls)),
    ...(day.budgetReset && { budgetResetAt: new Date(day.budgetReset).toISOString() }),
    resetAt: new Date(day.reset).toISOString()
  };
}

// A single SQLite-backed Durable Object serializes admission for the whole site.
// One bounded record that is deleted after the UTC day. No text, raw IPs or results in storage:
// networks are counted by a hash salted with a random value that is deleted with the record.
export class ReviewQuota {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
    this.ceiling = dailyCeiling(env);
  }

  today(now) {
    const day = this.storage.kv.get('usage');
    if (day && day.reset > now) return day;
    // Account for any verified pre-launch probe calls made outside this Worker.
    const probes = this.env.PROBE_DAY === new Date(now).toISOString().slice(0, 10)
      ? Number(this.env.PROBE_CALLS) : 0;
    const calls = Number.isInteger(probes) && probes >= 0 && probes <= this.ceiling ? probes : this.ceiling;
    // Carry only the sitewide stop across UTC days, never browser identifiers.
    const budgetReset = day?.budgetReset > now ? day.budgetReset : null;
    return { reset: nextDay(now), calls, browsers: {}, recent: [], budgetReset };
  }

  snapshot(day, id) {
    return snapshot(day, id, this.ceiling);
  }

  async networkKey(ip) {
    const salt = this.storage.transactionSync(() => {
      const day = this.today(Date.now());
      if (!day.salt) {
        day.salt = crypto.randomUUID();
        this.storage.kv.put('usage', day);
      }
      return day.salt;
    });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + network(ip)));
    return { salt, key: [...new Uint8Array(hash, 0, 12)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  }

  alarm() {
    const day = this.storage.kv.get('usage');
    if (!day) return;
    const now = Date.now();
    if (day.reset > now) return this.storage.setAlarm(day.reset);
    if (day.budgetReset > now) {
      this.storage.kv.put('usage', { budgetReset: day.budgetReset, reset: day.reset });
      return this.storage.setAlarm(day.budgetReset);
    }
    this.storage.kv.delete('usage');
  }

  reserve(id, from) {
    return this.storage.transactionSync(() => {
      const now = Date.now();
      const day = this.today(now);
      const browser = day.browsers[id];
      const reject = (code, status = 429) => ({ response: json({ ...this.snapshot(day, id), code }, status) });
      if (day.budgetReset) return reject('budget_limit');
      if (day.stop === 'paused') return reject('paused', 503);
      if (browser?.success) return reject('browser_limit');
      if (day.stop || day.calls >= this.ceiling) return reject('site_limit');
      const networks = day.networks ?? {};
      if (networks[from.key] >= IP_CALLS) return reject('ip_limit');
      if (browser?.until > now) return reject('busy', 409);
      day.recent = day.recent.filter(time => time > now - 60000);
      // A salt from yesterday means the day turned over mid-request: ask for a fresh try.
      if (day.recent.length >= MINUTE_CALLS || browser?.last > now - 5000 || day.salt !== from.salt) return reject('slow_down');
      const token = crypto.randomUUID();
      day.calls++;
      day.recent.push(now);
      networks[from.key] = (networks[from.key] ?? 0) + 1;
      day.networks = networks;
      day.browsers[id] = { token, last: now, until: now + 45000 };
      this.storage.kv.put('usage', day);
      return { token, reset: day.reset };
    });
  }

  finish(id, ticket, result) {
    return this.storage.transactionSync(() => {
      const now = Date.now();
      const day = this.today(now);
      if (result.code === 'budget_limit') {
        const started = new Date(ticket.reset - DAY);
        const reset = Date.UTC(started.getUTCFullYear(), started.getUTCMonth() + 1, 1);
        // A late rejection from last month says nothing about this month's budget.
        if (reset <= now) return json({ ...this.snapshot(day, id), code: 'unavailable' }, 503);
        day.budgetReset = reset;
      }
      if (day.reset === ticket.reset) {
        const browser = day.browsers[id];
        if (browser?.token !== ticket.token) return json({ code: 'unavailable' }, 503);
        day.browsers[id] = { last: browser.last, success: !result.code };
        if (['site_limit', 'paused'].includes(result.code)) day.stop = result.code;
      }
      if (day.reset === ticket.reset || result.code === 'budget_limit') this.storage.kv.put('usage', day);
      const status = { timeout: 504, paused: 503, site_limit: 429, budget_limit: 429, unavailable: 503, invalid_result: 502 };
      return json({ ...this.snapshot(day, id), ...result }, status[result.code] ?? 200);
    });
  }

  async fetch(request) {
    const id = request.headers.get(HEADER);
    if (request.method === 'GET') return json(this.snapshot(this.today(Date.now()), id));
    const draft = await request.json();
    const provider = reviewProvider(this.env);
    // A configuration change still taking effect must not stop the site for the rest of the day.
    if (!provider) return json({ ...this.snapshot(this.today(Date.now()), id), code: 'paused' }, 503);
    const ticket = this.reserve(id, await this.networkKey(request.headers.get(IP_HEADER)));
    if (ticket.response) return ticket.response;
    await this.storage.setAlarm(ticket.reset);
    await this.storage.sync();
    if (Date.now() >= ticket.reset) return json({ code: 'unavailable' }, 503);
    const result = await review(draft.text, provider, draft);
    return this.finish(id, ticket, result);
  }
}

async function api(request, env, url) {
  const status = url.pathname === '/api/status';
  if (!status && url.pathname !== '/api/review') return json({ code: 'invalid' }, 404);
  if (request.method !== (status ? 'GET' : 'POST')) return json({ code: 'invalid' }, 405);
  if (url.search || (!status && request.headers.get('origin') !== url.origin)) return json({ code: 'invalid' }, 403);

  const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-swash=([a-f0-9-]{36})(?:;|$)/)?.[1];
  if (!status && !cookie) return json({ code: 'invalid' }, 400);
  if (!env.QUOTA || !reviewProvider(env)) {
    return json({ enabled: false, code: 'paused', remaining: 0, siteRemaining: 0,
      resetAt: new Date(nextDay(Date.now())).toISOString() }, status ? 200 : 503);
  }

  const draft = status ? {} : await readDraft(request);
  if (draft.code) return json({ code: draft.code }, draft.code === 'too_large' ? 413 : 400);
  const id = cookie ?? crypto.randomUUID();
  const quota = env.QUOTA.getByName('public-beta');
  const response = await quota.fetch('https://quota.internal/', {
    method: request.method,
    headers: { [HEADER]: id, [IP_HEADER]: request.headers.get('cf-connecting-ip') ?? '' },
    body: status ? undefined : JSON.stringify(draft)
  });
  if (cookie || !response.ok) return response;
  const out = new Response(response.body, response);
  const expiry = new Date(nextDay(Date.now())).toUTCString();
  out.headers.set('set-cookie', COOKIE + '=' + id + '; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=' + expiry);
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, url);
    } catch {
      return json({ code: 'unavailable' }, 503);
    }
  }
};
