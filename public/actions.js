import { matchesQuote, validIssues } from './essay.js?v=1.4';

// One reversible decision per live essay. Nothing here is saved with the draft.
const lastDecision = new WeakMap();

function changed(doc) {
  doc.version++;
  doc.updatedAt = Date.now();
  lastDecision.delete(doc);
}

export function receiveReview(doc, original, version, issues, overview) {
  if (typeof original !== 'string' || !Number.isSafeInteger(version) || version < 0
    || version > doc.version || !validIssues(original, issues)) return false;

  doc.review = {
    id: crypto.randomUUID(), original,
    readOnly: version !== doc.version || original !== doc.text,
    issues: issues.map(({ quote, replacement, message, severity, start, end }) => ({
      quote, replacement, message, severity, start, end, sourceStart: start
    })),
    ...(overview?.length && { overview: overview.map(({ area, message }) => ({ area, message })) })
  };
  doc.note = '';
  doc.updatedAt = Date.now();
  lastDecision.delete(doc);
  return true;
}

function editedRange(before, after, range) {
  const delta = after.length - before.length;
  if (range && !range.type?.startsWith('history')) {
    let { start, end } = range;
    if (start === end && delta < 0 && range.type === 'deleteContentBackward') start += delta;
    if (start === end && delta < 0 && range.type === 'deleteContentForward') end -= delta;
    if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end
      && end <= before.length && end + delta >= start
      && after.startsWith(before.slice(0, start)) && after.endsWith(before.slice(end))) {
      return { start, end };
    }
  }
  // Undo and input methods can omit the changed range. Include every ambiguous
  // character of a repeated phrase, so an identical copy never inherits a fix.
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  let suffix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  while (suffix < limit && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  return {
    start: Math.min(prefix, limit - suffix),
    end: before.length - Math.min(suffix, limit - prefix)
  };
}

function updateText(doc, text, range, manual = false) {
  const { review } = doc;
  // An empty result only describes the exact text that was reviewed.
  if (review && !review.issues.length) review.readOnly = true;
  if (review && !review.readOnly) {
    const { start, end } = editedRange(doc.text, text, range);
    if (manual && !/[a-z]/i.test(doc.text.slice(0, start) + doc.text.slice(end))) {
      review.readOnly = true;
      doc.text = text;
      return;
    }
    const delta = text.length - doc.text.length;
    for (const issue of review.issues) {
      if (issue.handled && issue.handled !== '已跳过') continue;
      if (issue.start >= end) {
        issue.start += delta;
        issue.end += delta;
      } else if (issue.end > start) {
        issue.handled = '原文已改';
        continue;
      }
      if (!matchesQuote(text, issue)) issue.handled = '原文已改';
    }
  }
  doc.text = text;
}

export function editText(doc, text, range) {
  if (typeof text !== 'string' || text === doc.text) return false;
  updateText(doc, text, range, true);
  doc.note = '';
  changed(doc);
  return true;
}

function currentIssue(doc, issue) {
  const { review } = doc;
  return review && !review.readOnly && review.issues.includes(issue)
    && review.original.slice(issue.sourceStart, issue.sourceStart + issue.quote.length) === issue.quote
    && validIssues(doc.text, review.issues.filter(item => !item.handled));
}

export function decide(doc, issue, action) {
  if (!['apply', 'skip'].includes(action) || !currentIssue(doc, issue) || issue.handled) return false;
  issue.handled = action === 'apply' ? '已采纳' : '已跳过';
  if (action === 'apply') {
    const { start, end, replacement } = issue;
    updateText(doc, doc.text.slice(0, start) + replacement + doc.text.slice(end), { start, end });
  }
  changed(doc);
  lastDecision.set(doc, {
    essayId: doc.id, version: doc.version, text: doc.text, reviewId: doc.review.id,
    issue, snapshot: { ...issue }
  });
  return true;
}

export function canUndo(doc) {
  const last = lastDecision.get(doc);
  return Boolean(last && last.essayId === doc.id && last.reviewId === doc.review?.id
    && last.version === doc.version && last.text === doc.text
    && Object.keys(last.snapshot).every(key => last.issue[key] === last.snapshot[key])
    && currentIssue(doc, last.issue));
}

export function undo(doc) {
  if (!canUndo(doc)) return false;
  const { issue } = lastDecision.get(doc);
  if (issue.handled === '已采纳') {
    const start = issue.start;
    const end = start + issue.replacement.length;
    updateText(doc, doc.text.slice(0, start) + issue.quote + doc.text.slice(end), { start, end });
  }
  delete issue.handled;
  changed(doc);
  return true;
}

export function canReopen(doc, issue) {
  const { review } = doc;
  return Boolean(issue?.handled === '已跳过' && review && !review.readOnly && review.issues.includes(issue)
    && review.original.slice(issue.sourceStart, issue.sourceStart + issue.quote.length) === issue.quote
    && validIssues(doc.text, review.issues.filter(item => !item.handled || item === issue)));
}

export function reopen(doc, issue) {
  if (!canReopen(doc, issue)) return false;
  delete issue.handled;
  changed(doc);
  return true;
}
