// The credit ledger. A review holds its credits while it runs, and gives them back unless it succeeds.
const DAY = 86400000;
export const STALE = 15 * 60000; // far longer than any review takes
const DAILY_RUNS = 60; // per account in 24 hours, failed ones included

const LEFT = '(credits - (SELECT count(*) FROM spends WHERE grant_id = grants.id))';
// A refund or chargeback ends a grant early.
const OPEN = 'user_id = ?1 AND starts_at <= ?2 AND coalesce(revoked_at, expires_at) > ?2';
// The monthly plan first, then whichever pack ends soonest.
const ORDER = "ORDER BY kind = 'pro' DESC, expires_at, id";

// Returns the credits of a review that never finished, for example after a crash.
function recover(env, user, now) {
  return [
    env.DB.prepare(`DELETE FROM spends WHERE review_id IN
      (SELECT id FROM reviews WHERE user_id = ?1 AND state = 'running' AND started_at <= ?2)`).bind(user, now - STALE),
    env.DB.prepare(`UPDATE reviews SET state = 'returned', code = 'timeout', ended_at = ?2
      WHERE user_id = ?1 AND state = 'running' AND started_at <= ?3`).bind(user, now, now - STALE)
  ];
}

// Days that Pro features other than new credits keep working after a renewal could not be charged.
function pastDueDays(env) {
  const days = Number(env.PAST_DUE_DAYS ?? 7);
  return Number.isInteger(days) && days >= 0 && days <= 30 ? days : 7;
}

// Used both for access and for deleting cloud copies. ?1 is the current time.
// Only the latest period of each subscription gets grace. Manual grants stand on their own.
// For active subscriptions, allow one day for a renewal charge to arrive.
export function proPeriods(env) {
  const grace = pastDueDays(env) * DAY;
  return `SELECT g.user_id, CASE
      WHEN g.revoked_at IS NOT NULL THEN g.revoked_at
      WHEN s.status = 'active' AND s.cancel_at IS NULL THEN g.expires_at + ${DAY}
      WHEN s.status = 'past_due' AND s.past_due_at IS NOT NULL THEN MAX(g.expires_at, s.past_due_at + ${grace})
      WHEN s.status = 'canceled' AND s.past_due_at IS NOT NULL AND s.canceled_at IS NOT NULL
        THEN MAX(g.expires_at, MIN(s.canceled_at, s.past_due_at + ${grace}))
      ELSE g.expires_at END AS until
    FROM grants g LEFT JOIN subscriptions s ON s.id = g.subscription_id
    WHERE g.kind = 'pro' AND g.starts_at <= ?1
      AND NOT EXISTS (SELECT 1 FROM grants newer WHERE newer.subscription_id = g.subscription_id AND newer.user_id = g.user_id
        AND newer.starts_at > g.starts_at AND newer.starts_at <= ?1)`;
}

// When Pro ends, or ended. null for an account that never had it.
export async function proUntil(env, user) {
  const row = await env.DB.prepare(`SELECT MAX(until) AS until FROM (${proPeriods(env)}) WHERE user_id = ?2`)
    .bind(Date.now(), user).first();
  return row?.until ?? null;
}

export async function balance(env, user) {
  const now = Date.now();
  const results = await env.DB.batch([
    ...recover(env, user, now),
    env.DB.prepare(`SELECT kind, credits AS total, ${LEFT} AS left, expires_at AS until FROM grants WHERE ${OPEN} ${ORDER}`).bind(user, now)
  ]);
  return results.at(-1).results;
}

// One transaction: either every credit is held and the review is recorded, or nothing changes.
export async function reserve(env, user, { id, words, credits }) {
  const now = Date.now();
  const results = await env.DB.batch([
    ...recover(env, user, now),
    env.DB.prepare(`SELECT (SELECT count(*) FROM reviews WHERE user_id = ?1 AND state = 'running') AS running,
      (SELECT count(*) FROM reviews WHERE user_id = ?1 AND started_at > ?3) AS runs,
      (SELECT coalesce(sum(${LEFT}), 0) FROM grants WHERE ${OPEN}) AS left`).bind(user, now, now - DAY),
    env.DB.prepare(`INSERT INTO reviews (id, user_id, words, state, started_at) SELECT ?3, ?1, ?4, 'running', ?2
      WHERE NOT EXISTS (SELECT 1 FROM reviews WHERE user_id = ?1 AND state = 'running')
        AND (SELECT count(*) FROM reviews WHERE user_id = ?1 AND started_at > ?5) < ?6
        AND (SELECT coalesce(sum(${LEFT}), 0) FROM grants WHERE ${OPEN}) >= ?7`)
      .bind(user, now, id, words, now - DAY, DAILY_RUNS, credits),
    ...Array.from({ length: credits }, (_, n) => env.DB.prepare(`INSERT INTO spends (review_id, n, grant_id)
      SELECT ?3, ?4, id FROM grants WHERE ${OPEN} AND ${LEFT} > 0 AND EXISTS (SELECT 1 FROM reviews WHERE id = ?3) ${ORDER} LIMIT 1`)
      .bind(user, now, id, n)),
    env.DB.prepare('SELECT count(*) AS held FROM spends WHERE review_id = ?1').bind(id)
  ]);
  if (results.at(-1).results[0].held === credits) return {};
  const { running, runs, left } = results[2].results[0];
  return { code: running ? 'busy' : left < credits ? 'no_credits' : runs >= DAILY_RUNS ? 'daily_limit' : 'unavailable' };
}

// Ends a running review once. False when it had already ended, so a late result is never charged.
export async function settle(env, id, code = null) {
  const now = Date.now();
  const results = await env.DB.batch([
    ...(code ? [env.DB.prepare(`DELETE FROM spends WHERE review_id =
      (SELECT id FROM reviews WHERE id = ?1 AND state = 'running')`).bind(id)] : []),
    env.DB.prepare(`UPDATE reviews SET state = ?2, code = ?3, ended_at = ?4 WHERE id = ?1 AND state = 'running' RETURNING id`)
      .bind(id, code ? 'returned' : 'done', code, now)
  ]);
  return results.at(-1).results.length === 1;
}
