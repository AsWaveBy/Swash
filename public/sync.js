// Keeps this browser and the account's cloud copy in step. The browser always saves first.
// Order matters: the library is written before the bookkeeping, so an interruption only repeats work.
import { newEssay } from './essay.js?v=1.4';
import { asCopy, describe, isBlank, local, merge, read } from './merge.js?v=1.4.10';

const KEY = 'swash-sync';
const GONE = 'swash-sync-gone';
const BUNDLE_BYTES = 512 * 1024;
const REQUEST_BYTES = 1.5 * 1024 * 1024;
const PUSH_ITEMS = 25;
const ROUNDS = 6;

export function createSync({ library, request, onApplied, onStatus, busy = () => false, storage = localStorage, locks = navigator.locks }) {
  const { state } = library;
  let status = { code: 'idle', at: 0 };
  let fresh = true;
  let again = false;

  const load = name => {
    try { return JSON.parse(storage.getItem(name)); } catch { return null; }
  };
  const meta = () => load(KEY);
  const put = value => storage.setItem(KEY, JSON.stringify(value));
  const goneIds = () => new Set(load(GONE) ?? []);
  const putGone = ids => (ids.size ? storage.setItem(GONE, JSON.stringify([...ids])) : storage.removeItem(GONE));

  function report(code, extra) {
    status = { code, at: code === 'done' ? Date.now() : status.at, ...extra };
    onStatus?.(status);
  }

  function off(code = 'idle') {
    storage.removeItem(KEY);
    storage.removeItem(GONE);
    report(code);
  }

  async function call(path, method = 'GET', body) {
    try {
      return await request('/api/sync' + path, body
        ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method }, 30000);
    } catch {
      return { ok: false, data: { code: 'offline' } };
    }
  }

  // Works out what the library should become. Changes nothing yet.
  async function plan(info, changes) {
    const mine = await local(state);
    const gone = goneIds();
    const items = { ...info.items };
    const held = { ...info.held };
    const essays = new Map(state.essays.map(doc => [doc.id, doc]));
    const cards = new Map();
    const renamed = new Map();
    const copies = [];
    let activeId = state.activeId;
    let touched = false;
    for (const { id, rev, body } of changes) {
      const doc = essays.get(id);
      const here = mine.get(id);
      let base = items[id];
      if (body === null) {
        delete held[id];
        gone.delete(id);
        if (!doc) delete items[id];
        // Changed here after it was deleted elsewhere: writing wins. Pushing it again brings it back.
        else if (!here || here.mark.e !== base?.e || here.mark.c !== base?.c) items[id] = { rev, e: '', c: '', ids: [] };
        else {
          essays.delete(id);
          cards.set(id, []);
          delete items[id];
          touched = true;
        }
        continue;
      }
      let theirs;
      try { theirs = await read(id, body); } catch {
        // Saved by a newer version of the page. Leave both sides alone until this one is updated.
        held[id] = 1;
        continue;
      }
      delete held[id];
      const sent = info.sent[id];
      // Our own earlier push, whose answer never arrived.
      if (sent && sent.e === theirs.mark.e && sent.c === theirs.mark.c) base = { ...sent, rev };
      const known = base && theirs.mark.e === base.e && theirs.mark.c === base.c;
      items[id] = { rev, ...theirs.mark };
      if (gone.has(id) && known) continue;
      gone.delete(id);
      if (doc && !here) {
        // Emptied here by hand, or unreadable here. Only replace an empty page.
        if (known || !isBlank(state, doc)) continue;
      }
      if (here && here.mark.e === theirs.mark.e && here.mark.c === theirs.mark.c) continue;
      const { bundle, copy } = here ? merge(here, theirs, base) : { bundle: theirs.bundle, copy: null };
      if (copy) {
        const next = { ...asCopy(copy), note: doc.note };
        renamed.set(next.id, id);
        essays.set(next.id, next);
        copies.push(next);
        if (activeId === id) activeId = next.id;
      }
      const same = here && !copy && JSON.stringify(bundle.essay) === JSON.stringify(here.bundle.essay);
      if (!same) essays.set(id, { ...bundle.essay });
      if (!same || JSON.stringify(bundle.cards) !== JSON.stringify(here.bundle.cards)) {
        cards.set(id, bundle.cards);
        touched = true;
      }
    }
    // A new device opens on real work instead of its first empty page.
    if (touched && state.essays.length === 1 && isBlank(state, state.essays[0]) && essays.size > 1) essays.delete(state.activeId);
    if (!essays.size) {
      const blank = newEssay();
      essays.set(blank.id, blank);
    }
    if (!essays.has(activeId)) activeId = [...essays.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
    // Keep the order of saved suggestions. New ones go last.
    const updated = new Map([...cards.values()].flat().map(card => [card.id, card]));
    const kept = state.cards.flatMap(card => {
      if (!cards.has(card.essayId)) return [card];
      const next = updated.get(card.id);
      updated.delete(card.id);
      return next ? [next] : [];
    });
    return {
      touched, renamed, copies, gone, items, held,
      next: { ...state, activeId, essays: [...essays.values()], cards: [...kept, ...updated.values()] }
    };
  }

  // Returns false when something was typed meanwhile, so the plan has to be made again.
  async function apply(info, changes, seq) {
    const before = JSON.stringify(state);
    const result = await plan(info, changes);
    if (result.touched && !await library.merge(result.next, before, result.renamed)) return false;
    if (!result.touched && JSON.stringify(state) !== before) return false;
    Object.assign(info, { items: result.items, held: result.held, seq });
    for (const { id } of changes) delete info.sent[id];
    // Deletions made in the meantime stay on the list.
    const now = goneIds();
    for (const { id } of changes) if (!result.gone.has(id)) now.delete(id);
    putGone(now);
    put(info);
    if (result.touched) onApplied?.({ copies: result.copies });
    return true;
  }

  async function pull(info) {
    for (let page = 0; page < 200; page++) {
      const { ok, data } = await call('?since=' + info.seq);
      if (!ok) return data?.code ?? 'offline';
      if (data.epoch !== info.epoch) return 'reset';
      for (let tries = 0; !await apply(info, data.items, data.seq); tries++) {
        if (!library.fresh()) return 'blocked';
        if (tries === 4) return 'later';
      }
      if (!data.more) return '';
    }
    return 'later';
  }

  async function push(info) {
    const outgoing = [];
    let large = 0;
    const mine = await local(state);
    for (const [id, item] of mine) {
      const base = info.items[id];
      if (!item || info.held[id] || (base?.e === item.mark.e && base.c === item.mark.c)) continue;
      const bytes = new TextEncoder().encode(item.body).length;
      if (bytes > BUNDLE_BYTES) large++;
      else outgoing.push({ id, base: base?.rev ?? 0, body: item.body, mark: item.mark, bytes });
    }
    const gone = goneIds();
    for (const id of gone) {
      if (!mine.has(id) && info.items[id]) outgoing.push({ id, base: info.items[id].rev, body: null, bytes: 0 });
      else gone.delete(id);
    }
    putGone(gone);
    let full = false;
    let conflict = false;
    while (outgoing.length) {
      const batch = [];
      for (let total = 0; outgoing.length && batch.length < PUSH_ITEMS && (!batch.length || total + outgoing[0].bytes * 1.1 < REQUEST_BYTES);) {
        total += outgoing[0].bytes * 1.1;
        batch.push(outgoing.shift());
      }
      for (const { id, mark } of batch) if (mark) info.sent[id] = mark;
      put(info);
      const { ok, data } = await call('', 'POST', { epoch: info.epoch, items: batch.map(({ id, base, body }) => ({ id, base, body })) });
      if (!ok) return { code: data?.code ?? 'offline' };
      const list = goneIds();
      for (const { id, rev, code } of data.results) {
        const { mark } = batch.find(item => item.id === id);
        delete info.sent[id];
        if (code === 'conflict') conflict = true;
        else if (code === 'full') full = true;
        else if (code) large++;
        else if (mark) info.items[id] = { rev, ...mark };
        else {
          delete info.items[id];
          list.delete(id);
        }
      }
      putGone(list);
      put(info);
    }
    return { conflict, full, large };
  }

  async function cycle() {
    const info = meta();
    if (!info) return;
    // An updated page may be able to read what an earlier one could not.
    if (fresh && Object.keys(info.held).length) Object.assign(info, { held: {}, seq: 0 });
    fresh = false;
    if (!library.fresh()) return report('blocked');
    report('syncing');
    // Missing without having been deleted: this browser lost it. Fetch it again, never delete it elsewhere.
    const gone = goneIds();
    for (const id of Object.keys(info.items)) {
      if (gone.has(id) || state.essays.some(doc => doc.id === id)) continue;
      delete info.items[id];
      info.seq = 0;
    }
    for (let round = 0; round < ROUNDS; round++) {
      let code = await pull(info);
      let result = {};
      if (!code && !library.fresh()) code = 'blocked';
      // Turned off while waiting for the network.
      if (!meta()) return;
      if (!code) ({ code = '', ...result } = await push(info));
      if (code === 'reset') return off('reset');
      if (code === 'pro_ended' && !result.conflict) return report('ended');
      if (code === 'later') return schedule();
      if (code) return report(code);
      if (!result.conflict) {
        const stuck = Object.keys(info.held).length;
        return report(result.full ? 'full' : stuck ? 'update' : 'done', { large: result.large });
      }
      // A conflict that a pull cannot explain means the bookkeeping is off. Look at everything again.
      if (round === 2) info.seq = 0;
    }
    schedule();
  }

  let running = null;
  // One run at a time across all tabs. A call during a run asks for one more.
  function run() {
    if (!meta() || busy()) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = locks.request(KEY, { ifAvailable: true }, lock => lock && cycle()).catch(() => report('failed')).finally(() => {
      running = null;
      if (again) {
        again = false;
        schedule();
      }
    });
    return running;
  }

  let timer;
  let waiting = 0;
  // Soon after typing pauses, and at least every 30 seconds while it goes on.
  function schedule() {
    if (!meta()) return;
    waiting ||= Date.now();
    if (status.code !== 'waiting') report('waiting');
    clearTimeout(timer);
    timer = setTimeout(() => {
      waiting = 0;
      run();
    }, Math.max(0, Math.min(4000, waiting + 30000 - Date.now())));
  }

  return {
    run, schedule, off,
    on: () => Boolean(meta()),
    status: () => status,
    counts: () => ({ essays: state.essays.filter(doc => !isBlank(state, doc)).length, cards: state.cards.length }),
    // Only an explicit deletion reaches the other devices.
    removed(id) {
      if (meta()) putGone(goneIds().add(id));
      schedule();
    },
    async start() {
      const { ok, data } = await call('/start', 'POST', {});
      if (!ok) return data?.code ?? 'offline';
      put({ epoch: data.epoch, seq: 0, items: {}, sent: {}, held: {} });
      storage.removeItem(GONE);
      await run();
      return '';
    },
    async erase() {
      const { ok, data } = await call('', 'DELETE');
      if (!ok) return data?.code ?? 'offline';
      off();
      return '';
    },
    async deleted() {
      const { ok, data } = await call('/deleted');
      return ok ? data.items : null;
    },
    async recover(id) {
      const { ok, data } = await call('/recover', 'POST', { id });
      if (!ok) return data?.code ?? 'offline';
      await run();
      return '';
    }
  };
}
