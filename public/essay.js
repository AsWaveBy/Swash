import { MAX_ISSUES } from './limits.js';
import { validPreferences } from './scenes.js';
import { t } from './i18n.js';
import { localizedTitle } from './prompts.js?v=1.4.3';

export function newEssay(text = '') {
  return {
    id: crypto.randomUUID(), title: '', text, version: 0, updatedAt: Date.now(),
    review: null, note: ''
  };
}

export function essayTitle(doc) {
  return localizedTitle(doc) || Array.from(doc.text.trim().split('\n', 1)[0]).slice(0, 48).join('') || t('我的英语作文', 'My English essay');
}

export function newLibrary() {
  const essay = newEssay();
  return { schema: 1, activeId: essay.id, essays: [essay], cards: [] };
}

const nonempty = value => typeof value === 'string' && Boolean(value.trim());
const offset = n => Number.isSafeInteger(n) && n >= 0;
const timestamp = n => offset(n) && n <= 8640000000000000;

function validFeedback(issue) {
  return issue && [issue.quote, issue.replacement, issue.message].every(s => nonempty(s) && s.length <= 500)
    && issue.quote.trim() !== issue.replacement.trim() && !issue.replacement.includes('\r')
    && /[a-zA-Z\p{Script=Han}]/u.test(issue.message) && ['error', 'suggestion'].includes(issue.severity);
}

// All positions are UTF-16 offsets, never a search for the first similar sentence.
export function matchesQuote(text, issue) {
  const { start, end, quote } = issue;
  return offset(start) && end === start + quote.length && text.slice(start, end) === quote
    && !(/^[a-z]/i.test(quote) && /[a-z]/i.test(text.charAt(start - 1)))
    && !(/[a-z]$/i.test(quote) && /[a-z]/i.test(text.charAt(end)));
}

export function validIssues(text, issues) {
  return Array.isArray(issues) && issues.length <= MAX_ISSUES && issues.every((issue, i) =>
    validFeedback(issue) && matchesQuote(text, issue) && (!i || issues[i - 1].end <= issue.start));
}

function validReview({ text, review, version }) {
  if (review === null) return true;
  if (!nonempty(review?.id) || typeof review.original !== 'string' || typeof review.readOnly !== 'boolean'
      || !Array.isArray(review.issues) || review.issues.length > MAX_ISSUES) return false;
  // Even after an edit, the original must explain every stored suggestion.
  const original = review.issues.map(issue => ({
    ...issue, start: issue?.sourceStart, end: issue?.sourceStart + issue?.quote?.length
  }));
  return validIssues(review.original, original)
    && (version > 0 || (review.original === text && review.issues.every(issue => issue.start === issue.sourceStart)))
    && review.issues.every(issue => [undefined, '已采纳', '已跳过', '原文已改'].includes(issue.handled))
    && (review.readOnly || validIssues(text, review.issues.filter(issue => !issue.handled)));
}

export function validLibrary(state) {
  if (state?.schema !== 1 || !Array.isArray(state.essays) || !Array.isArray(state.cards)) return false;
  const ids = new Set();
  for (const doc of state.essays) {
    if (!nonempty(doc?.id) || ids.has(doc.id) || !offset(doc.version) || !timestamp(doc.updatedAt)
        || !validPreferences(doc)
        || typeof doc.title !== 'string' || typeof doc.text !== 'string' || typeof doc.note !== 'string'
        || !validReview(doc)) return false;
    ids.add(doc.id);
  }
  return ids.has(state.activeId) && state.cards.every(card => validFeedback(card)
    && nonempty(card.id) && ids.has(card.essayId) && nonempty(card.reviewId)
    && offset(card.sourceStart) && typeof card.mastered === 'boolean'
    && (card.stage === undefined || offset(card.stage))
    && (card.dueAt === undefined || timestamp(card.dueAt)));
}
