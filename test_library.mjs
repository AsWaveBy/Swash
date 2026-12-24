// Saved libraries must stay readable: longer reviews, notes on structure, and everything older.
import assert from 'node:assert/strict';
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.document ??= { documentElement: {}, querySelectorAll: () => [], addEventListener() {} };
const { validLibrary, newLibrary } = await import('./public/essay.js');
const { sceneChoice, scenes } = await import('./public/scenes.js');
const { inputError, MAX_ISSUES, DAILY_CALLS } = await import('./public/limits.js');

function library(count, extra = {}) {
  const state = newLibrary();
  const doc = state.essays[0];
  doc.text = Array.from({ length: count }, (_, i) => `Yesterday I go to shop ${i}.`).join('\n');
  let from = 0;
  const issues = Array.from({ length: count }, () => {
    const start = doc.text.indexOf('go', from);
    from = start + 2;
    return { start, end: start + 2, sourceStart: start, quote: 'go', replacement: 'went', message: 'Use the past form.', severity: 'error' };
  });
  doc.review = { id: 'r', original: doc.text, readOnly: false, issues, ...extra };
  return state;
}
const note = { area: 'structure', message: 'Say what each shop has in common before listing them.' };

assert.ok(validLibrary(newLibrary()));
assert.ok(validLibrary(library(5)), 'reviews saved before this release');
assert.ok(validLibrary(library(16)), 'two sections of eight');
assert.ok(validLibrary(library(40)));
assert.ok(!validLibrary(library(41)));
assert.ok(validLibrary(library(16, { overview: [note, { ...note, area: 'tone' }] })));
assert.ok(!validLibrary(library(5, { overview: [{ area: 'structure', message: '' }] })));
assert.ok(!validLibrary(library(5, { overview: 'text' })));
const broken = library(5);
broken.essays[0].review.issues[0].quote = 'gone';
assert.ok(!validLibrary(broken), 'suggestions must still match the text');
// Essays saved while the contexts were named after exams still open, under the new names.
for (const [saved, shown] of [['ielts', 'ielts'], ['cet4', 'cet4'], ['cet6', 'cet4'], [undefined, 'general']]) {
  const state = newLibrary();
  if (saved) state.essays[0].scene = saved;
  assert.ok(validLibrary(state));
  assert.equal(sceneChoice(saved), shown);
}
assert.ok(!/雅思|四级|六级/.test(Object.values(scenes).join()));
// The free limits have not moved.
assert.deepEqual([MAX_ISSUES, DAILY_CALLS], [5, 50]);
assert.equal(inputError('word '.repeat(501)), 'too_long');
console.log('Saved libraries: ok');
