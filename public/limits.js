// Shared with the Worker. Byte limits apply to the original text, before JSON escaping.
export const MAX_WORDS = 500;
export const MAX_BYTES = 6000;
export const MAX_ISSUES = 5;
export const DAILY_CALLS = 50;

export function wordCount(text) {
  return text.match(/[a-z]+(?:['’‐‑-][a-z]+)*/gi)?.length ?? 0;
}

// budget_limit adds budgetResetAt (ISO UTC); resetAt is always the daily reset.
// Additional server codes: invalid, paused, browser_limit, site_limit,
// busy, slow_down, timeout, unavailable, invalid_result. Only success uses a browser credit.
export function inputError(text) {
  if (typeof text !== 'string') return 'invalid';
  if (new TextEncoder().encode(text).length > MAX_BYTES) return 'too_large';
  const words = wordCount(text);
  if (!words) return 'empty';
  return words > MAX_WORDS ? 'too_long' : null;
}
