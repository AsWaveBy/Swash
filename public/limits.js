// Shared with the Worker. Byte limits apply to the original text, before JSON escaping.
export const MAX_WORDS = 500;
export const MAX_BYTES = 6000;
export const MAX_ISSUES = 5;
export const DAILY_CALLS = 50;
// Reviews paid for with credits.
export const PAID_WORDS = 3000;
export const PAID_BYTES = 36000;
export const PAID_SINGLE = 1500; // longer drafts use two credits
export const creditsFor = words => words > PAID_SINGLE ? 2 : 1;

export function wordCount(text) {
  return text.match(/[a-z]+(?:['’‐‑-][a-z]+)*/gi)?.length ?? 0;
}

// budget_limit adds budgetResetAt (ISO UTC); resetAt is always the daily reset.
// Additional server codes: invalid, paused, browser_limit, site_limit,
// busy, slow_down, timeout, unavailable, invalid_result. Only success uses a browser credit.
export function inputError(text, words = MAX_WORDS, bytes = MAX_BYTES) {
  if (typeof text !== 'string') return 'invalid';
  if (new TextEncoder().encode(text).length > bytes) return 'too_large';
  const count = wordCount(text);
  if (!count) return 'empty';
  return count > words ? 'too_long' : null;
}
