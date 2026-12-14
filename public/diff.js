import { t } from './i18n.js';

// Match words in order so repeated phrases are compared in context. Limit work
// for unusually large local edits (the personal editor itself has no size cap).
export function compareText(before, after, left, right) {
  left.textContent = before;
  right.textContent = after;
  if (before === after) return t('两份正文相同。', 'The drafts are identical.');
  const tooLong = t('改动较长，请直接对照两份正文。', 'These drafts are too long to highlight. Compare them side by side.');
  if (before.length + after.length > 30000) return tooLong;
  const tokenize = text => text.match(/[\p{L}\p{N}’']+|\s+|./gu) || [];
  const a = tokenize(before);
  const b = tokenize(after);
  if ((a.length + 1) * (b.length + 1) > 4000000) return tooLong;
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? 1 + lengths[i + 1][j + 1]
        : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  left.replaceChildren();
  right.replaceChildren();
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      left.append(a[i++]);
      right.append(b[j++]);
      continue;
    }
    const remove = j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1]);
    const mark = document.createElement(remove ? 'del' : 'ins');
    mark.textContent = remove ? a[i++] : b[j++];
    (remove ? left : right).append(mark);
  }
  return t('原稿标出删去的内容，当前稿标出新增的内容。', 'The original shows deletions. The current draft shows additions.');
}
