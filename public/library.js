import { newEssay, newLibrary, validLibrary } from './essay.js?v=1.4';
import { t } from './i18n.js';

const key = 'swash-library';
const draftKey = 'swash-draft';
const messages = {
  conflict: ['其他页面已更改本机作文。本页不会覆盖它，请先复制需要的内容，再刷新页面。',
    'Another tab changed your essays. This tab will not overwrite them. Copy any writing you want to keep, then reload.'],
  unreadable: ['无法读取本机学习数据。为保护原稿，本页不会保存，请先复制需要的内容。如需清除，请在浏览器设置中清除此网站的数据。',
    'Could not read your local data. Saving is off to protect your drafts. Copy any writing you want to keep. To erase this data, clear site data in your browser settings.'],
  unavailable: ['浏览器无法保存这次更改。请在离开前复制需要的内容。',
    'Your browser could not save this change. Copy any writing you want to keep before leaving.'],
  changed: ['学习数据已有更新，请重新确认要删除的内容。',
    'Your data changed. Check what you want to delete and confirm again.'],
  deletion: ['未能确认删除结果。请先复制需要的内容，再刷新核对。',
    'Could not confirm the deletion. Copy any writing you want to keep, then reload to check.'],
  unsafe: ['浏览器无法安全保存本机作文。请在离开前复制需要的内容。',
    'Your browser cannot safely save essays here. Copy any writing you want to keep before leaving.']
};

function readDraft(raw) {
  const draft = JSON.parse(raw);
  if (typeof draft?.text !== 'string') throw new Error();
  return {
    text: draft.text.replace(/\r\n?/g, '\n'),
    title: typeof draft.title === 'string' ? draft.title : ''
  };
}

// A deletion can be interrupted between writes to the two keys. Identify
// only that old copy on restart, without keeping the deleted text in the library.
async function fingerprint(raw) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function openLibrary(onStatus) {
  let state = newLibrary();
  let stored, draft, digest;
  let legacy = null;
  let blocked = '';
  let status = '';
  let dirty = false;
  let editSpan;

  function report(code) {
    status = code;
    onStatus(code ? t(...messages[code]) : '');
  }

  function warn(event) {
    event.preventDefault();
    event.returnValue = true;
  }

  function current() {
    if (!blocked && (localStorage.getItem(key) !== stored || localStorage.getItem(draftKey) !== draft)) {
      blocked = 'conflict';
      report(blocked);
    }
    return !blocked;
  }

  function persist(raw) {
    localStorage.setItem(key, raw);
    const verified = localStorage.getItem(key);
    if (verified !== raw) throw new Error();
    stored = verified;
  }

  function write(value) {
    editSpan = undefined;
    const raw = JSON.stringify(value);
    if (!validLibrary(JSON.parse(raw))) throw new Error();
    persist(raw);
    if (value.retiring) return;
    // Locate the complete, unique JSON object only after a verified full write.
    // Remember offsets, never a second copy of the essays or cards.
    const doc = value.essays.find(item => item.id === value.activeId);
    const encoded = JSON.stringify(doc);
    const start = raw.indexOf(encoded);
    if (start >= 0 && start === raw.lastIndexOf(encoded)) {
      editSpan = { doc, start, end: start + encoded.length };
    }
  }

  function writeEdit({ doc, start, end }) {
    // Only this essay can have changed. Its ID and all previously validated
    // references are unchanged. Keep the exact verified bytes on both sides.
    const encoded = JSON.stringify(doc);
    const changed = { schema: state.schema, activeId: state.activeId, essays: [JSON.parse(encoded)], cards: [] };
    if (!validLibrary(changed)) throw new Error();
    persist(stored.slice(0, start) + encoded + stored.slice(end));
    editSpan.end = start + encoded.length;
  }

  function commit(next = state) {
    if (!current()) return false;
    const keep = legacy && next.essays.some(doc => doc.id === legacy.id);
    if (draft !== null && !keep) {
      write({ ...next, legacy: null, retiring: digest });
      if (!current()) return false;
      localStorage.removeItem(draftKey);
      if (localStorage.getItem(draftKey) !== null) throw new Error();
      draft = legacy = null;
    }
    if (next === state && editSpan && editSpan.doc.id === state.activeId) writeEdit(editSpan);
    else write({ ...next, legacy });
    if (next !== state) Object.assign(state, next);
    dirty = false;
    window.removeEventListener('beforeunload', warn);
    report('');
    return true;
  }

  async function save(next, edited) {
    // Invalidate before requesting the lock. Even an earlier queued keystroke
    // must commit subsequent bookmarks, reviews and other non-typing changes.
    if (!edited || editSpan?.doc !== edited) editSpan = undefined;
    // A confirmed removal must not replace essays imported while waiting for the lock.
    const before = next && JSON.stringify(state);
    dirty = true;
    window.addEventListener('beforeunload', warn);
    if (blocked) return false;
    try {
      // Compare and write under one origin-wide lock. A queued request can
      // include newer keystrokes, so skip it if a previous one saved them all.
      const saved = await navigator.locks.request(key, () => {
        if (next && JSON.stringify(state) !== before) {
          report('changed');
          return false;
        }
        return (!next && !dirty) || commit(next);
      });
      if (saved) api.changed?.();
      return saved;
    } catch {
      // A destructive operation may have reached the first verified write.
      // Never autosave the old in-memory copy over that recovery marker.
      if (next) blocked = 'deletion';
      report(blocked || 'unavailable');
      return false;
    }
  }

  async function append({ essays, cards }) {
    if (blocked || (draft !== null && !legacy)) return false;
    // A review or a local edit can finish while the import waits for the lock.
    // Keep live essay references and only commit the exact merge just confirmed.
    const before = JSON.stringify(state);
    try {
      const saved = await navigator.locks.request(key, () => JSON.stringify(state) === before && commit({
        ...state, essays: state.essays.concat(essays), cards: state.cards.concat(cards)
      }));
      if (saved) api.changed?.();
      return saved;
    } catch {
      // An additive write never retires a draft. A full store need not disable editing.
      return false;
    }
  }

  // Takes in changes from another device. Refuses if anything was typed since `before` was read.
  async function merge(next, before, renamed) {
    if (blocked || (draft !== null && !legacy)) return false;
    try {
      return await navigator.locks.request(key, () => {
        if (JSON.stringify(state) !== before) return false;
        const live = new Map(state.essays.map(doc => [doc.id, doc]));
        if (!commit(next)) return false;
        // The page and a running review hold on to these objects, so refill them instead of replacing them.
        const moved = new Set(renamed.values());
        state.essays = state.essays.map(doc => {
          const old = live.get(renamed.get(doc.id) ?? (moved.has(doc.id) ? '' : doc.id));
          if (!old || old === doc) return doc;
          for (const name of Object.keys(old)) delete old[name];
          return Object.assign(old, doc);
        });
        editSpan = undefined;
        return true;
      });
    } catch {
      report(blocked || 'unavailable');
      return false;
    }
  }

  function fresh() {
    try { return current(); } catch { return false; }
  }

  async function restore() {
    stored = localStorage.getItem(key);
    draft = localStorage.getItem(draftKey);
    let retiring;
    if (stored !== null) {
      const saved = JSON.parse(stored);
      if (!validLibrary(saved)) throw new Error();
      const { schema, activeId, essays, cards } = saved;
      state = { schema, activeId, essays, cards };
      ({ legacy, retiring } = saved);
      if (legacy !== null) {
        if (typeof legacy?.raw !== 'string' || !state.essays.some(doc => doc.id === legacy.id)) throw new Error();
        readDraft(legacy.raw);
      }
      if (retiring !== undefined
          && (legacy || typeof retiring !== 'string' || !/^[0-9a-f]{64}$/.test(retiring))) throw new Error();
    }

    if (draft === null && !legacy && !retiring) return;
    if (draft !== null) digest = await fingerprint(draft);
    if (legacy && draft === legacy.raw) return;

    // The previous release may have edited or cleared its copy during a
    // rollback. Keep any independent edits and reviews in the upgraded app.
    const incoming = draft !== null && digest !== retiring ? readDraft(draft) : null;
    if (legacy) {
      const old = readDraft(legacy.raw);
      const doc = state.essays.find(item => item.id === legacy.id);
      if (!doc.version && !doc.review && !doc.note && doc.text === old.text && doc.title === old.title
          && !state.cards.some(card => card.essayId === doc.id)) {
        state.essays = state.essays.filter(item => item !== doc);
        if (!state.essays.length && !incoming) state = newLibrary();
        else if (state.activeId === doc.id) state.activeId = state.essays[0]?.id;
      }
      legacy = null;
    }
    if (incoming) {
      const doc = stored === null ? state.essays[0] : newEssay();
      Object.assign(doc, incoming);
      if (stored !== null) state.essays.push(doc);
      state.activeId = doc.id;
      // Preserve every unknown field and the original line endings verbatim.
      legacy = { id: doc.id, raw: draft };
    }
    if (!blocked) {
      try { commit(); } catch { report('unavailable'); }
    }
  }

  try {
    if (navigator.locks) await navigator.locks.request(key, restore);
    else {
      blocked = 'unsafe';
      await restore();
    }
  } catch (error) {
    blocked = error?.name === 'SecurityError' ? 'unavailable' : 'unreadable';
  }
  if (blocked) report(blocked);

  function check() {
    try { current(); } catch { report('unavailable'); }
  }
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === draftKey || event.key === null) check();
  });
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
    else if (dirty && !blocked) save();
  });
  // Sync sets `changed` to hear about every verified save.
  const api = { state, save, saveEdit: doc => save(undefined, doc), append, merge, fresh, changed: null, refreshStatus: () => report(status) };
  return api;
}
