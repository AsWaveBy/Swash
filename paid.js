import { currentUser } from './account.js';
import { STALE, reserve, settle } from './credits.js';
import { combine, plan, runStep } from './fullreview.js';
import { json, readJson } from './http.js';
import { paidProvider } from './providers.js';
import { PAID_BYTES, PAID_WORDS, creditsFor, inputError, wordCount } from './public/limits.js';
import { validPreferences } from './public/scenes.js';

const KEEP = 3600000;
const STARTS = 3;

// One per account. The review runs in an alarm, so closing the page or losing the network does not stop it.
// The draft and result are deleted once the page confirms it has them, after a failure, or within an hour.
export class PaidReview {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }

  // Never brings back a job that was deleted or replaced meanwhile.
  save(job) {
    if (this.storage.kv.get('job')?.id === job.id) this.storage.kv.put('job', job);
  }

  async clear() {
    this.storage.kv.delete('job');
    await this.storage.deleteAlarm();
  }

  async fetch(request) {
    if (request.method === 'POST') {
      const { id, essay, draft } = await request.json();
      const results = plan(draft.text).map(() => null);
      this.storage.kv.put('job', { id, essay, draft, results, state: 'running', starts: 0, started: Date.now() });
      await this.storage.setAlarm(Date.now());
      return json({ id, essay, state: 'running', done: 0, total: results.length }, 202);
    }
    const job = this.storage.kv.get('job');
    if (request.method === 'DELETE') {
      const { id } = await request.json();
      if (job && (id === undefined || (id === job.id && job.state === 'ready'))) await this.clear();
      return json({ state: 'none' });
    }
    if (!job) return json({ state: 'none' });
    const { id, essay, draft, results, state, code } = job;
    if (state !== 'ready' && Date.now() - job.started >= STALE) {
      // The ledger has given the credits back by now. Do not leave the page waiting.
      await this.clear();
      return json({ id, essay, state: 'failed', code: 'timeout' });
    }
    if (state !== 'ready') return json({ id, essay, state: 'running', done: results.filter(Boolean).length, total: results.length });
    return json(code ? { id, essay, state: 'failed', code } : { id, essay, state: 'done', text: draft.text, ...combine(results) });
  }

  async work(job) {
    const provider = paidProvider(this.env);
    if (!provider) return 'paused';
    const steps = plan(job.draft.text);
    try {
      await Promise.all(steps.map(async (_, i) => {
        if (job.results[i]) return;
        const result = await runStep(steps, i, job.draft, provider);
        if (result.code) throw result.code;
        if (job.state !== 'running') return;
        job.results[i] = result;
        this.save(job);
      }));
      return null;
    } catch (code) {
      return typeof code === 'string' ? code : 'unavailable';
    }
  }

  // Cloudflare calls this again if it throws or the machine restarts. Finished steps are not repeated.
  async alarm() {
    const job = this.storage.kv.get('job');
    if (!job) return;
    if (job.state === 'running') {
      job.starts++;
      this.save(job);
      job.code = job.starts > STARTS ? 'unavailable' : await this.work(job);
      job.state = 'settling';
      this.save(job);
    }
    if (job.state === 'settling') {
      if (!await settle(this.env, job.id, job.code) && !job.code) job.code = 'timeout';
      job.state = 'ready';
      job.until = Date.now() + KEEP;
      if (job.code) delete job.draft;
      if (job.code) job.results = [];
      this.save(job);
    }
    if (job.until <= Date.now()) return this.clear();
    if (this.storage.kv.get('job')) await this.storage.setAlarm(job.until);
  }
}

function readDraft(data) {
  if (typeof data.text !== 'string' || !validPreferences(data) || !['zh', 'en'].includes(data.explanation)
    || !/^[\w-]{1,64}$/.test(data.essay ?? '')
    || Object.keys(data).some(key => !['text', 'scene', 'level', 'explanation', 'essay'].includes(key))) return { code: 'invalid' };
  const { essay, ...draft } = data;
  return { essay, draft, code: inputError(data.text, PAID_WORDS, PAID_BYTES) };
}

export async function paidApi(request, env, url) {
  if (url.pathname !== '/api/reviews') return json({ code: 'invalid' }, 404);
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) return json({ code: 'invalid' }, 405);
  if (url.search || (request.method !== 'GET' && request.headers.get('origin') !== url.origin)) return json({ code: 'invalid' }, 403);
  const user = await currentUser(request, env);
  if (!user || !env.PAID) return json({ code: 'signed_out' }, 401);
  const job = env.PAID.getByName(user.id);
  const send = (method, body) => job.fetch('https://paid.internal/', { method, body: body && JSON.stringify(body) });
  if (request.method === 'GET') return send('GET');

  const { data, code } = await readJson(request, request.method === 'POST' ? PAID_BYTES * 2 + 512 : 200);
  if (code) return json({ code }, code === 'too_large' ? 413 : 400);
  if (request.method === 'DELETE') return typeof data.id === 'string' ? send('DELETE', { id: data.id }) : json({ code: 'invalid' }, 400);
  const { essay, draft, code: problem } = readDraft(data);
  if (problem) return json({ code: problem }, problem === 'too_large' ? 413 : 400);
  if (!paidProvider(env)) return json({ code: 'paused' }, 503);

  const id = crypto.randomUUID();
  const words = wordCount(draft.text);
  const held = await reserve(env, user.id, { id, words, credits: creditsFor(words) });
  if (held.code) return json({ code: held.code }, { busy: 409, no_credits: 402, daily_limit: 429 }[held.code] ?? 503);
  try {
    const response = await send('POST', { id, essay, draft });
    if (response.status === 202) return response;
  } catch { /* Fall through and give the credits back. */ }
  await settle(env, id, 'unavailable');
  return json({ code: 'unavailable' }, 503);
}
