// Merging essays between devices. Pure functions, no network and no storage.
// A bundle is one essay with its review and saved suggestions: the unit that is synced.
import { snapshot } from './backup.js?v=1.4.13';
import { essayTitle } from './essay.js?v=1.4';
import { t } from './i18n.js';

const order = (a, b) => (a.id < b.id ? -1 : 1);
const source = ({ reviewId, sourceStart, quote, replacement }) => JSON.stringify([reviewId, sourceStart, quote, replacement]);

export const isBlank = (state, doc) => !doc.text.trim() && !doc.title && !doc.review
  && !state.cards.some(card => card.essayId === doc.id);

// Checks everything before it can reach the library, and fixes the field order so equal content is equal text.
function clean(essay, cards) {
  const { promptId, ...doc } = essay;
  if (promptId !== undefined && (typeof promptId !== 'string' || promptId.length > 100)) throw new Error();
  const data = snapshot({ schema: 1, activeId: doc.id, essays: [{ ...doc, note: '' }], cards }, true);
  return { essay: { ...data.essays[0], ...(promptId !== undefined && { promptId }) }, cards: data.cards.sort(order) };
}

function fromState(state, doc) {
  return clean(doc, state.cards.filter(card => card.essayId === doc.id));
}

// Two texts, so that practicing a card never looks like an edit to the essay.
const texts = ({ essay, cards }) => ({ e: JSON.stringify(essay), c: JSON.stringify(cards) });

async function digest(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(hash, 0, 18)));
}

export async function describe(bundle) {
  const { e, c } = texts(bundle);
  const [eh, ch] = await Promise.all([digest(e), digest(c)]);
  return { bundle, body: `{"essay":${e},"cards":${c}}`, mark: { e: eh, c: ch, ids: bundle.cards.map(card => card.id) } };
}

export async function local(state) {
  const all = new Map();
  for (const doc of [...state.essays]) {
    if (isBlank(state, doc)) continue;
    let bundle = null;
    try { bundle = fromState(state, doc); } catch { /* Left out of sync, and never overwritten. */ }
    all.set(doc.id, bundle && await describe(bundle));
  }
  return all;
}

// Throws when this page cannot read the bundle, for example one saved by a newer version.
export async function read(id, body) {
  const { essay, cards } = JSON.parse(body);
  if (essay?.id !== id) throw new Error();
  return describe(clean(essay, cards));
}

const further = (a, b) => (b.stage ?? 0) - (a.stage ?? 0) || Number(b.mastered) - Number(a.mastered)
  || (b.dueAt ?? 0) - (a.dueAt ?? 0) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);

// A card missing on one side was removed there if both sides had it before.
function mergeCards(mine, theirs, known) {
  const before = new Set(known);
  const other = [new Map(mine.map(card => [card.id, card])), new Map(theirs.map(card => [card.id, card]))];
  const kept = new Map();
  for (const card of [...mine, ...theirs]) {
    const both = other.every(side => side.has(card.id));
    if (!both && before.has(card.id)) continue;
    const best = both ? other.map(side => side.get(card.id)).sort(further)[0] : card;
    // Two devices can save the same suggestion under different ids.
    const twin = kept.get(source(card));
    if (!twin) kept.set(source(card), best);
    else if (twin.id !== best.id) {
      const [first] = [twin, best].sort(further);
      kept.set(source(card), { ...first, id: twin.id < best.id ? twin.id : best.id });
    }
  }
  return [...kept.values()].sort(order);
}

const handled = essay => essay.review?.issues.filter(issue => issue.handled).length ?? 0;

// Returns the bundle to keep under this id and, when both were rewritten, the local one as a copy.
export function merge(mine, theirs, base) {
  const same = mine.mark.e === theirs.mark.e;
  const iChanged = mine.mark.e !== base?.e;
  const theyChanged = theirs.mark.e !== base?.e;
  const a = mine.bundle.essay;
  const b = theirs.bundle.essay;
  const cards = mergeCards(mine.bundle.cards, theirs.bundle.cards, base?.ids ?? []);
  let essay = b;
  let copy = null;
  if (!same && iChanged && !theyChanged) essay = a;
  else if (!same && iChanged) {
    const alike = a.text === b.text && a.title === b.title && (!a.review || !b.review || a.review.id === b.review.id);
    // Only progress differs: keep the side that has a review, or has worked through more of it.
    if (alike) essay = (handled(a) - handled(b) || Number(Boolean(a.review)) - Number(Boolean(b.review)) || a.updatedAt - b.updatedAt) > 0 ? a : b;
    else copy = a;
  }
  // Saved suggestions stay with one essay, so none shows up twice in Practice.
  return { bundle: clean(essay, consistent(essay, cards)), copy };
}

// A saved suggestion must still match its review if that review is the one kept.
function consistent(essay, cards) {
  return cards.filter(card => card.reviewId !== essay.review?.id || essay.review.issues.some(issue =>
    ['sourceStart', 'quote', 'replacement', 'message', 'severity'].every(key => issue[key] === card[key])));
}

export function asCopy({ promptId, ...essay }) {
  const title = Array.from(essayTitle(essay)).slice(0, 60).join('');
  return { ...essay, id: crypto.randomUUID(), title: t(`${title}（另一份）`, `${title} (other version)`) };
}
