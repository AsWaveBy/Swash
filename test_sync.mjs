// Sync between devices, run against real SQLite through the Worker's own routes. No network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { memoryD1 } from './test_d1.mjs';

// Devices take turns, so each one can own the browser globals while it acts.
const listeners = { addEventListener() {}, removeEventListener() {}, documentElement: {}, querySelectorAll: () => [], hidden: false };
Object.assign(globalThis, { window: listeners, document: listeners, localStorage: { getItem: () => null, setItem() {} } });
const held = new Map();
const locks = { typing: null, async request(name, options, task = options) {
  if (name === 'swash-library' && this.typing) { const type = this.typing; this.typing = null; type(); }
  if (options.ifAvailable && held.get(name)) return task(null);
  while (held.get(name)) await held.get(name);
  let release;
  held.set(name, new Promise(resolve => { release = resolve; }));
  try { return await task({}); } finally { held.delete(name); release(); }
} };
Object.defineProperty(globalThis, 'navigator', { value: { locks, language: 'en' }, configurable: true });
globalThis.setTimeout = () => 0;

const { default: worker } = await import('./worker.js');
const { openLibrary } = await import('./public/library.js');
const { createSync } = await import('./public/sync.js');
const { newEssay, validLibrary } = await import('./public/essay.js');
const { isBlank, describe, local } = await import('./public/merge.js');

const DAY = 86400000;
const START = Date.UTC(2027, 0, 15, 12);
let now = START;
Date.now = () => ++now;
let seed = Number(process.argv[2] ?? 1);
const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };

function site() {
  const { db, DB } = memoryD1();
  const env = { DB, ACCOUNTS: 'on', ACCOUNT_SECRET: 'x'.repeat(32), EMAIL: {} };
  const account = (name, { pro = 30 * DAY } = {}) => {
    const token = createHash('sha256').update(name).digest('hex');
    db.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run(name, name + '@example.com', now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), name, now, now + 900 * DAY);
    if (pro) db.prepare("INSERT INTO grants (id, user_id, kind, source, credits, starts_at, expires_at) VALUES (?, ?, 'pro', ?, 40, ?, ?)").run('g-' + name, name, 's-' + name, now, now + pro);
    return token;
  };
  const call = async (token, path, options = {}) => {
    const response = await worker.fetch(new Request('https://swash.test' + path, { ...options,
      headers: { cookie: '__Host-swash-session=' + token, origin: 'https://swash.test', ...options.headers } }), env);
    return { ok: response.ok, status: response.status, headers: response.headers, data: await response.json() };
  };
  return { db, env, account, call };
}

function memoryStorage() {
  const map = new Map();
  return { map, failOn: null, getItem: key => map.get(key) ?? null, removeItem: key => { map.delete(key); },
    setItem(key, value) {
      if (this.failOn === key) { this.failOn = null; throw new Error('crash'); }
      map.set(key, String(value));
    } };
}

async function device(server, token) {
  const self = { storage: memoryStorage(), copies: 0, loss: null, during: null, requests: 0 };
  self.use = () => { globalThis.localStorage = self.storage; };
  self.request = async (path, options) => {
    self.requests++;
    const { loss } = self;
    if (loss === 'request') throw new Error('offline');
    const result = await server.call(token, path, options);
    self.during?.();
    self.during = null;
    if (loss === 'answer') throw new Error('offline');
    return result;
  };
  self.open = async () => {
    self.use();
    held.clear();
    self.library = await openLibrary(message => { self.error = message; });
    self.state = self.library.state;
    self.sync = createSync({ library: self.library, request: self.request, storage: self.storage, locks,
      onApplied: ({ copies }) => { self.copies += copies.length; } });
  };
  self.run = async () => { self.use(); await self.sync.run(); return self.sync.status().code; };
  self.start = async () => { self.use(); return self.sync.start(); };
  self.write = async (text, doc = newEssay()) => {
    self.use();
    if (!self.state.essays.includes(doc)) {
      self.state.essays.unshift(doc);
      self.state.activeId = doc.id;
    }
    type(doc, text);
    await self.library.save();
    return doc;
  };
  self.remove = async doc => {
    self.use();
    const essays = self.state.essays.filter(item => item !== doc);
    if (!essays.length) essays.push(newEssay());
    await self.library.save({ ...self.state, activeId: self.state.activeId === doc.id ? essays[0].id : self.state.activeId,
      essays, cards: self.state.cards.filter(card => card.essayId !== doc.id) });
    self.sync.removed(doc.id);
  };
  self.find = text => self.state.essays.find(doc => doc.text.includes(text));
  self.texts = () => self.state.essays.filter(doc => !isBlank(self.state, doc)).map(doc => doc.text).sort();
  await self.open();
  return self;
}

function type(doc, text) {
  doc.text = text;
  doc.version++;
  doc.updatedAt = Date.now();
  if (doc.review) doc.review = { ...doc.review, readOnly: true };
}

function addReview(doc) {
  if (!doc.text.startsWith('She go ')) return false;
  const issue = { quote: 'She go', replacement: 'She goes', message: 'Use “goes” with “she”.', severity: 'error', start: 0, end: 6, sourceStart: 0 };
  doc.review = { id: crypto.randomUUID(), original: doc.text, readOnly: false, issues: [issue], overview: [{ area: 'flow', message: 'Link the ideas.' }] };
  doc.updatedAt = Date.now();
  return true;
}

function addCard(state, doc) {
  const [issue] = doc.review.issues;
  const { quote, replacement, message, severity, sourceStart } = issue;
  const card = { id: crypto.randomUUID(), essayId: doc.id, reviewId: doc.review.id, sourceStart, quote, replacement, message, severity, mastered: false };
  state.cards.unshift(card);
  return card;
}

const bodies = async self => [...await local(self.state)].map(([id, item]) => [id, item.body]).sort();
async function same(...devices) {
  const [first, ...rest] = await Promise.all(devices.map(bodies));
  for (const other of rest) assert.deepEqual(other, first);
}

// Two devices taking turns never see a copy.
{
  const server = site();
  const token = server.account('a');
  const phone = await device(server, token);
  const laptop = await device(server, token);
  const doc = await laptop.write('She go home.');
  addReview(doc);
  addCard(laptop.state, doc);
  await laptop.library.save();
  assert.deepEqual(laptop.sync.counts(), { essays: 1, cards: 1 });
  assert.equal(laptop.requests, 0, 'nothing is sent before sync is turned on');
  assert.equal(await laptop.start(), '');
  assert.equal(laptop.sync.status().code, 'done');
  assert.equal(await phone.start(), '');
  assert.equal(phone.state.essays.length, 1, 'the first empty page makes room');
  await same(phone, laptop);
  const live = phone.state.essays[0];
  for (let i = 0; i < 4; i++) {
    await phone.write(phone.state.essays[0].text + ' phone' + i, phone.state.essays[0]);
    assert.equal(await phone.run(), 'done');
    await laptop.run();
    assert.equal(laptop.state.essays[0], laptop.state.essays[0]);
    await laptop.write(laptop.state.essays[0].text + ' laptop' + i, laptop.state.essays[0]);
    await laptop.run();
    await phone.run();
  }
  await same(phone, laptop);
  assert.equal(phone.state.essays[0], live, 'an open essay keeps its identity while it is refreshed');
  assert.equal(phone.copies + laptop.copies, 0);
  // Practicing on one device while writing on the other is not a conflict.
  phone.use();
  Object.assign(phone.state.cards[0], { stage: 3, dueAt: START + 9 * DAY });
  await phone.library.save();
  await laptop.write(laptop.state.essays[0].text + ' more', laptop.state.essays[0]);
  for (const d of [phone, laptop, phone]) await d.run();
  await same(phone, laptop);
  assert.equal(phone.copies + laptop.copies, 0);
  assert.equal(laptop.state.cards[0].stage, 3);
  assert.match(laptop.state.essays[0].text, /more$/);
  // The answer to an upload is lost and writing goes on. That is not a conflict with oneself.
  await laptop.write(laptop.state.essays[0].text + ' sent', laptop.state.essays[0]);
  laptop.loss = 'answer';
  let calls = 0;
  const { request } = laptop;
  laptop.use();
  const flaky = createSync({ library: laptop.library, storage: laptop.storage, locks, request: async (...args) => {
    laptop.loss = calls++ ? 'answer' : null;
    return request(...args);
  } });
  await flaky.run();
  assert.equal(flaky.status().code, 'offline');
  laptop.loss = null;
  await laptop.write(laptop.state.essays[0].text + ' and on', laptop.state.essays[0]);
  for (const d of [laptop, phone]) await d.run();
  assert.equal(phone.copies + laptop.copies, 0);
  assert.match(phone.state.essays[0].text, /sent and on$/);
  // An unchanged library sends nothing but the question.
  const before = laptop.requests;
  await laptop.run();
  assert.equal(laptop.requests - before, 1);

  // Both rewrote it: both versions stay, and the one being typed stays open.
  const open = laptop.state.essays[0];
  await phone.write('Phone version.', phone.state.essays[0]);
  await laptop.write('Laptop version.', open);
  await phone.run();
  await laptop.run();
  await phone.run();
  assert.deepEqual(laptop.texts(), ['Laptop version.', 'Phone version.']);
  assert.equal(open.text, 'Laptop version.');
  assert.equal(laptop.state.activeId, open.id);
  assert.match(open.title, /other version/);
  await same(phone, laptop);

  // Deleting reaches the other device, and can be undone from the cloud.
  await phone.remove(phone.find('Phone version.'));
  await phone.run();
  await laptop.run();
  assert.deepEqual(laptop.texts(), ['Laptop version.']);
  const [lost] = await laptop.sync.deleted();
  assert.equal(lost.text, 'Phone version.');
  assert.equal(await laptop.sync.recover(lost.id), '');
  await phone.run();
  assert.deepEqual(phone.texts(), ['Laptop version.', 'Phone version.']);
  // Changed here, deleted there: writing wins.
  await phone.remove(phone.find('Phone version.'));
  await laptop.write('Phone version, improved.', laptop.find('Phone version.'));
  for (const d of [phone, laptop, phone]) await d.run();
  assert.ok(phone.find('improved'));
  await same(phone, laptop);

  // This browser loses its library but not its bookkeeping. Nothing may be deleted elsewhere.
  phone.storage.map.delete('swash-library');
  await phone.open();
  assert.equal(phone.texts().length, 0);
  await phone.run();
  await laptop.run();
  assert.equal(phone.texts().length, 2);
  await same(phone, laptop);

  // A second tab with an old copy must not write over newer work.
  const stale = await openLibrary(() => {});
  phone.use();
  const tab = createSync({ library: await openLibrary(() => {}), request: phone.request, storage: phone.storage, locks });
  await phone.write('Newest words.', phone.find('improved'));
  await phone.run();
  await tab.run();
  assert.equal(tab.status().code, 'blocked');
  assert.ok(stale);
  await laptop.run();
  assert.ok(laptop.find('Newest words.'));

  // Erasing the cloud copy turns sync off everywhere and leaves local work alone.
  laptop.use();
  assert.equal(await laptop.sync.erase(), '');
  assert.equal(laptop.sync.on(), false);
  assert.equal(server.db.prepare('SELECT count(*) AS n FROM bundles').get().n, 0);
  assert.equal(await phone.run(), 'reset');
  assert.equal(phone.sync.on(), false);
  assert.equal(phone.texts().length, 2);
  // Turning it on again with the same essays on both sides makes no copies.
  phone.copies = laptop.copies = 0;
  await phone.start();
  await laptop.start();
  await phone.run();
  await same(phone, laptop);
  assert.equal(phone.copies + laptop.copies, 0);
}

// Plans, access and limits.
{
  const server = site();
  const pro = server.account('pro');
  const free = server.account('free', { pro: 0 });
  const other = server.account('other');
  const post = (token, path, body, headers) => server.call(token, path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
  assert.equal((await server.call('0'.repeat(64), '/api/sync')).status, 401);
  assert.equal((await server.call(free, '/api/sync')).data.code, 'pro_only');
  assert.equal((await post(free, '/api/sync/start', {})).status, 402);
  assert.equal((await post(pro, '/api/sync/start', {}, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await server.call(pro, '/api/sync', { method: 'PUT' })).status, 405);
  assert.equal((await server.call(pro, '/api/sync/nope')).status, 404);
  assert.equal((await server.call(pro, '/api/sync?since=-1')).status, 400);
  const { data: { epoch } } = await post(pro, '/api/sync/start', {});
  assert.equal((await post(pro, '/api/sync/start', {})).data.epoch, epoch, 'a second device joins the same library');
  const body = (id, text) => JSON.stringify({ essay: { id, text }, cards: [] });
  const push = (token, items, e = epoch) => post(token, '/api/sync', { epoch: e, items });
  for (const items of [[], [{ id: 'a', base: 0, body: body('b', 'x') }], [{ id: 'a', base: -1, body: null }], [{ id: '../a', base: 0, body: null }],
    [{ id: 'a', base: 0, body: '{' }], [{ id: 'a', base: 0, body: null }, { id: 'a', base: 0, body: null }], Array(26).fill({ id: 'a', base: 0, body: null })]) {
    assert.equal((await push(pro, items)).status, 400);
  }
  assert.deepEqual((await push(pro, [{ id: 'a', base: 0, body: body('a', 'one') }, { id: 'b', base: 0, body: body('b', 'two') }])).data.results, [{ id: 'a', rev: 1 }, { id: 'b', rev: 2 }]);
  assert.deepEqual((await push(pro, [{ id: 'a', base: 0, body: body('a', 'late') }])).data.results, [{ id: 'a', code: 'conflict' }]);
  assert.deepEqual((await push(pro, [{ id: 'a', base: 1, body: body('a', 'next') }])).data.results, [{ id: 'a', rev: 3 }]);
  assert.equal((await push(other, [{ id: 'a', base: 3, body: body('a', 'stolen') }])).data.code, 'reset', 'another account cannot write here');
  await post(other, '/api/sync/start', {});
  assert.equal((await push(other, [{ id: 'a', base: 3, body: body('a', 'stolen') }])).data.code, 'reset');
  assert.deepEqual((await server.call(other, '/api/sync')).data.items, []);
  assert.deepEqual((await push(pro, [{ id: 'big', base: 0, body: body('big', 'x'.repeat(520 * 1024)) }])).data.results, [{ id: 'big', code: 'too_large' }]);
  // Filling the account stops new uploads, never the existing ones.
  server.db.prepare("INSERT INTO bundles VALUES ('pro', 'fill', 4, '{}', ?, 0, NULL)").run(30 * 1024 * 1024 - 100);
  server.db.prepare("UPDATE libraries SET seq = 4 WHERE user_id = 'pro'").run();
  assert.deepEqual((await push(pro, [{ id: 'c', base: 0, body: body('c', 'y'.repeat(200)) }])).data.results, [{ id: 'c', code: 'full' }]);
  server.db.prepare("DELETE FROM bundles WHERE id = 'fill'").run();
  // Pages stay small, and nothing is skipped between them.
  for (let i = 0; i < 12; i++) await push(pro, [{ id: 'p' + i, base: 0, body: body('p' + i, 'z'.repeat(400000)) }]);
  const seen = [];
  let since = 0;
  let pages = 0;
  for (let more = true; more; pages++) {
    const { data } = await server.call(pro, '/api/sync?since=' + since);
    seen.push(...data.items.map(item => item.id));
    ({ seq: since, more } = data);
  }
  assert.ok(pages > 2);
  assert.equal(new Set(seen).size, 14);

  // The export holds everything and belongs to one account.
  await push(pro, [{ id: 'b', base: 2, body: null }]);
  const file = await server.call(pro, '/api/account/export');
  assert.match(file.headers.get('content-disposition'), /Swash-account-2027-01-15\.json/);
  assert.equal(file.data.account.email, 'pro@example.com');
  assert.equal(file.data.essays.length, 14);
  assert.ok(file.data.essays.find(item => item.essay.id === 'b').deletedAt);
  assert.equal((await server.call('0'.repeat(64), '/api/account/export')).status, 401);
  assert.equal((await server.call(free, '/api/account/export')).data.essays.length, 0);
  assert.equal((await server.call(pro, '/api/account')).data.pro > now, true);
  assert.equal((await server.call(free, '/api/account')).data.pro, null);

  // Deleted essays go after 30 days. The whole copy goes 30 days after Pro ended.
  const clean = () => worker.scheduled({}, server.env);
  await clean();
  assert.equal((await server.call(pro, '/api/sync/deleted')).data.items.length, 1);
  now = START + 31 * DAY;
  await clean();
  const count = () => server.db.prepare("SELECT count(*) AS n FROM bundles WHERE user_id = 'pro'").get().n;
  assert.equal(count(), 13);
  assert.equal((await push(pro, [{ id: 'n', base: 0, body: body('n', 'late') }])).data.code, 'pro_ended');
  assert.equal((await server.call(pro, '/api/sync')).data.items.length > 0, true, 'still readable for 30 days');
  now = START + 61 * DAY;
  assert.equal((await server.call(pro, '/api/sync')).data.code, 'pro_only');
  await clean();
  assert.equal(count(), 0);
  now = START;
}

// A failed renewal has a short sync grace period, then a full 30 days to retrieve the copy.
{
  const server = site();
  const token = server.account('renewal', { pro: DAY });
  const due = now + DAY;
  const laptop = await device(server, token);
  await laptop.write('Keep this draft.');
  await laptop.start();
  server.db.prepare("UPDATE grants SET subscription_id = 'sub' WHERE user_id = 'renewal'").run();
  server.db.prepare(`INSERT INTO subscriptions (id, user_id, customer_id, status, started_at, past_due_at, version)
    VALUES ('sub', 'renewal', 'customer', 'past_due', ?1, ?2, 1)`).run(START, due);
  const until = async () => (await server.call(token, '/api/account')).data.pro;
  const stored = () => server.db.prepare('SELECT count(*) AS n FROM bundles').get().n;
  now = due + 6 * DAY;
  assert.equal(await until(), due + 7 * DAY);
  assert.deepEqual((await server.call(token, '/api/account')).data.credits, []);
  server.env.PAST_DUE_DAYS = '0';
  assert.equal(await until(), due);
  delete server.env.PAST_DUE_DAYS;
  const cancel = at => server.db.prepare("UPDATE subscriptions SET status = 'canceled', canceled_at = ?1").run(at);
  cancel(due + 3 * DAY);
  assert.equal(await until(), due + 3 * DAY, 'an early cancellation ends grace at cancellation');
  cancel(due - 1);
  assert.equal(await until(), due, 'a paid period is never shortened by cancellation');
  server.db.exec("UPDATE subscriptions SET status = 'past_due', canceled_at = NULL");
  now = due + 30 * DAY;
  await worker.scheduled({}, server.env);
  assert.equal(stored(), 1, 'the original period end is too early for cleanup');
  cancel(now);
  assert.equal(await until(), due + 7 * DAY, 'late cancellation preserves grace already used');
  now = due + 37 * DAY - 60000;
  await worker.scheduled({}, server.env);
  assert.equal((await server.call(token, '/api/sync')).data.items.length, 1);
  now = due + 37 * DAY;
  await worker.scheduled({}, server.env);
  assert.equal(stored(), 0);
  assert.equal((await server.call(token, '/api/sync')).data.code, 'pro_only');
  now = START;
}

// A refunded renewal must not revive grace on the previous period. A separate grant still works.
{
  const server = site();
  const token = server.account('renewal');
  server.db.prepare("UPDATE grants SET subscription_id = 'sub', revoked_at = ?1").run(now);
  server.db.prepare(`INSERT INTO grants (id, user_id, kind, source, credits, starts_at, expires_at, subscription_id)
    VALUES ('old', 'renewal', 'pro', 'old', 40, ?1, ?2, 'sub')`).run(now - 30 * DAY, now);
  server.db.prepare(`INSERT INTO subscriptions (id, user_id, customer_id, status, started_at, past_due_at, version)
    VALUES ('sub', 'renewal', 'customer', 'past_due', ?1, ?2, 1)`).run(now - 30 * DAY, now);
  const until = async () => (await server.call(token, '/api/account')).data.pro;
  assert.equal(await until(), START);
  server.db.exec("UPDATE subscriptions SET status = 'active', past_due_at = NULL");
  assert.equal(await until(), START);
  server.db.prepare(`INSERT INTO grants (id, user_id, kind, source, credits, starts_at, expires_at)
    VALUES ('manual', 'renewal', 'pro', 'manual', 40, ?1, ?2)`).run(START, START + DAY);
  assert.equal(await until(), START + DAY);
  now = START;
}

// Deleting the account removes the cloud copy too.
{
  const server = site();
  const token = server.account('a');
  const laptop = await device(server, token);
  await laptop.write('Private words.');
  await laptop.start();
  await server.call(token, '/api/account/delete', { method: 'POST', body: '{"email":"a@example.com"}', headers: { 'content-type': 'application/json' } });
  for (const table of ['users', 'sessions', 'libraries', 'bundles', 'grants']) assert.equal(server.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
  assert.equal(await laptop.run(), 'signed_out');
  assert.deepEqual(laptop.texts(), ['Private words.']);
}

// A bundle this page cannot read is left alone on both sides.
{
  const server = site();
  const token = server.account('a');
  const laptop = await device(server, token);
  const doc = await laptop.write('Mine.');
  await laptop.start();
  const strange = JSON.stringify({ essay: { ...doc, future: true }, cards: [] });
  server.db.prepare('UPDATE bundles SET body = ?, rev = 2').run(strange);
  server.db.prepare('UPDATE libraries SET seq = 2').run();
  await laptop.write('Mine, edited.', doc);
  assert.equal(await laptop.run(), 'update');
  assert.equal(server.db.prepare('SELECT body FROM bundles').get().body, strange);
  assert.equal(doc.text, 'Mine, edited.');
}

// Random work on several devices with lost requests, lost answers, crashes and typing mid-sync.
// Every word written must survive unless someone deleted the essay while seeing that word.
async function storm(runs, steps) {
  for (let r = 0; r < runs; r++) {
    const from = seed;
    try {
      const server = site();
      const token = server.account('a');
      const devices = [await device(server, token), await device(server, token), await device(server, token)];
      const words = new Set();
      const dropped = new Set();
      let n = 0;
      const word = () => { const value = `w${++n}.`; words.add(value); return value; };
      const append = doc => type(doc, doc.text ? doc.text + ' ' + word() : 'She go ' + word());
      for (const d of devices) {
        if (random(2)) await d.write('She go ' + word());
        await d.start();
      }
      for (let i = 0; i < steps; i++) {
        const d = devices[random(3)];
        d.use();
        const docs = d.state.essays.filter(doc => doc.text);
        const doc = docs[random(docs.length || 1)];
        const act = random(20);
        if (act < 1 || !doc) await d.write('She go ' + word());
        else if (act < 7) { append(doc); await d.library.saveEdit(doc); }
        else if (act < 8) { if (addReview(doc)) await d.library.save(); }
        else if (act < 10) {
          if (doc.review && !d.state.cards.some(card => card.reviewId === doc.review.id)) { addCard(d.state, doc); await d.library.save(); }
          else if (d.state.cards.length) { const card = d.state.cards[random(d.state.cards.length)]; card.stage = (card.stage ?? 0) + 1; await d.library.save(); }
        } else if (act < 11) {
          for (const value of doc.text.match(/w\d+\./g)) dropped.add(value);
          await d.remove(doc);
        } else if (act < 12) { d.storage.failOn = 'swash-sync'; await d.run(); d.storage.failOn = null; await d.open(); }
        else if (act < 13) await d.open();
        else {
          d.loss = [null, null, null, 'request', 'answer'][random(5)];
          if (!random(3)) d.during = () => { const open = d.state.essays.find(item => item.text); if (open) { append(open); d.library.saveEdit(open); } };
          if (!random(3)) locks.typing = () => { const open = d.state.essays.find(item => item.text); if (open) append(open); };
          await d.run();
          d.loss = d.during = locks.typing = null;
          d.use();
          await d.library.save();
        }
        assert.ok(validLibrary(d.state));
      }
      for (let i = 0; i < 4; i++) for (const d of devices) { if (!i) await d.open(); assert.equal(await d.run(), 'done'); }
      await same(...devices);
      const left = devices[0].texts().join(' ');
      for (const value of words) assert.ok(left.includes(value) || dropped.has(value), 'lost ' + value);
      const stored = server.db.prepare('SELECT count(*) AS n FROM bundles WHERE deleted_at IS NULL').get().n;
      assert.equal(stored, devices[0].texts().length);
      copies += devices.reduce((sum, d) => sum + d.copies, 0);
    } catch (error) {
      console.error('storm failed, seed', from);
      throw error;
    }
  }
}
let copies = 0;
await storm(Number(process.argv[3] ?? 40), Number(process.argv[4] ?? 80));
console.log(`Sync: ok (${copies} copies kept in random runs)`);
process.exit(0);
