// Cloud copies of essays for Pro. The browser stays the place of work: it pulls what changed,
// merges, then pushes. The server never merges. It refuses a push based on an older revision.
import { currentUser } from './account.js';
import { proUntil } from './credits.js';
import { json, readJson } from './http.js';

const DAY = 86400000;
export const KEEP = 30 * DAY; // deleted essays, and everything after Pro ends
const BUNDLE_BYTES = 512 * 1024;
const LIBRARY_BYTES = 30 * 1024 * 1024;
const REQUEST_BYTES = 2 * 1024 * 1024;
const PUSH_ITEMS = 25;
const PAGE_BYTES = 2 * 1024 * 1024;

const size = text => new TextEncoder().encode(text).length;
const goodId = id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);

// The page validates everything it receives. This only keeps rows consistent with their id.
function goodBody(id, body) {
  try {
    const { essay, cards, ...rest } = JSON.parse(body);
    return !Object.keys(rest).length && essay.id === id && typeof essay.text === 'string'
      && Array.isArray(cards) && cards.every(card => card.essayId === id);
  } catch {
    return false;
  }
}

async function pull(env, user, url) {
  const since = Number(url.searchParams.get('since') ?? 0);
  if (!Number.isSafeInteger(since) || since < 0) return json({ code: 'invalid' }, 400);
  const library = await env.DB.prepare('SELECT epoch, seq FROM libraries WHERE user_id = ?1').bind(user).first();
  if (!library) return json({ epoch: null, seq: 0, items: [], more: false });
  // Sizes first, so that one page never loads the whole library.
  const { results } = await env.DB.prepare(`SELECT rev, CASE WHEN deleted_at IS NULL THEN bytes ELSE 0 END AS bytes FROM bundles
    WHERE user_id = ?1 AND rev > ?2 ORDER BY rev LIMIT 201`).bind(user, since).run();
  let total = 0;
  let last = since;
  let count = 0;
  for (const row of results) {
    if (count === 200 || (count && total + row.bytes > PAGE_BYTES)) break;
    total += row.bytes;
    last = row.rev;
    count++;
  }
  const page = count ? await env.DB.prepare(`SELECT id, rev, CASE WHEN deleted_at IS NULL THEN body END AS body FROM bundles
    WHERE user_id = ?1 AND rev > ?2 AND rev <= ?3 ORDER BY rev`).bind(user, since, last).run() : { results: [] };
  const more = count < results.length;
  // Without more pages, everything up to seq has been seen, including rows that moved on.
  return json({ epoch: library.epoch, seq: more ? last : Math.max(last, library.seq), items: page.results, more });
}

async function push(env, user, data) {
  const { epoch, items } = data;
  if (!Array.isArray(items) || !items.length || items.length > PUSH_ITEMS || typeof epoch !== 'string'
      || new Set(items.map(item => item?.id)).size !== items.length
      || items.some(item => !goodId(item?.id) || !Number.isSafeInteger(item.base) || item.base < 0
        || (item.body !== null && (typeof item.body !== 'string' || !goodBody(item.id, item.body))))) {
    return json({ code: 'invalid' }, 400);
  }
  const now = Date.now();
  const statements = items.flatMap(({ id, base, body }) => {
    const bytes = body === null ? 0 : size(body);
    if (bytes > BUNDLE_BYTES) return [env.DB.prepare('SELECT 1 WHERE 0'), env.DB.prepare('SELECT 1 WHERE 0')];
    // Accept only what builds on the stored revision. Deleting keeps the body for recovery.
    const write = body === null
      ? env.DB.prepare(`UPDATE bundles SET deleted_at = COALESCE(deleted_at, ?5), updated_at = ?5,
          rev = (SELECT seq + 1 FROM libraries WHERE user_id = ?1)
        WHERE user_id = ?1 AND id = ?2 AND rev = ?3
          AND EXISTS (SELECT 1 FROM libraries WHERE user_id = ?1 AND epoch = ?4) RETURNING rev`).bind(user, id, base, epoch, now)
      : env.DB.prepare(`INSERT INTO bundles (user_id, id, rev, body, bytes, updated_at)
        SELECT ?1, ?2, seq + 1, ?6, ?7, ?5 FROM libraries WHERE user_id = ?1 AND epoch = ?4
          AND ?7 + (SELECT COALESCE(SUM(bytes), 0) FROM bundles WHERE user_id = ?1 AND id <> ?2) <= ?8
        ON CONFLICT (user_id, id) DO UPDATE SET rev = excluded.rev, body = excluded.body, bytes = excluded.bytes,
          updated_at = excluded.updated_at, deleted_at = NULL WHERE bundles.rev = ?3
        RETURNING rev`).bind(user, id, base, epoch, now, body, bytes, LIBRARY_BYTES);
    return [write, env.DB.prepare(`UPDATE libraries SET seq = seq + 1 WHERE user_id = ?1
      AND EXISTS (SELECT 1 FROM bundles WHERE user_id = ?1 AND id = ?2 AND rev = seq + 1)`).bind(user, id)];
  });
  const results = await env.DB.batch(statements);
  const { results: stored } = await env.DB.prepare(`SELECT id, rev FROM bundles WHERE user_id = ?1 AND id IN (${items.map((_, i) => '?' + (i + 2))})`)
    .bind(user, ...items.map(item => item.id)).run();
  const current = new Map(stored.map(row => [row.id, row.rev]));
  const library = await env.DB.prepare('SELECT epoch FROM libraries WHERE user_id = ?1').bind(user).first();
  if (library?.epoch !== epoch) return json({ code: 'reset' }, 409);
  return json({ results: items.map(({ id, base, body }, i) => {
    const rev = results[i * 2].results[0]?.rev;
    if (rev) return { id, rev };
    // Deleting what is already gone needs nothing more.
    if (body === null && !current.has(id)) return { id, rev: 0 };
    if (body !== null && size(body) > BUNDLE_BYTES) return { id, code: 'too_large' };
    return { id, code: current.has(id) && current.get(id) !== base ? 'conflict' : 'full' };
  }) });
}

const cloudCopy = env => env.DB.prepare(`SELECT id, body, updated_at, deleted_at FROM bundles WHERE user_id = ?1 ORDER BY updated_at DESC`);

async function deleted(env, user) {
  const { results } = await env.DB.prepare(`SELECT id, deleted_at,
      json_extract(body, '$.essay.title') AS title, substr(json_extract(body, '$.essay.text'), 1, 80) AS text
    FROM bundles WHERE user_id = ?1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100`).bind(user).run();
  return json({ items: results.map(row => ({ id: row.id, title: row.title, text: row.text, until: row.deleted_at + KEEP })) });
}

async function recover(env, user, id) {
  const [row] = await env.DB.batch([
    env.DB.prepare(`UPDATE bundles SET deleted_at = NULL, updated_at = ?3, rev = (SELECT seq + 1 FROM libraries WHERE user_id = ?1)
      WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NOT NULL RETURNING rev`).bind(user, id, Date.now()),
    env.DB.prepare(`UPDATE libraries SET seq = seq + 1 WHERE user_id = ?1
      AND EXISTS (SELECT 1 FROM bundles WHERE user_id = ?1 AND id = ?2 AND rev = seq + 1)`).bind(user, id)
  ]);
  return row.results.length ? json({ id }) : json({ code: 'gone' }, 404);
}

// Everything the account holds, in one file. Works with or without Pro.
export async function exportApi(request, env, url) {
  if (request.method !== 'GET' || url.search) return json({ code: 'invalid' }, 405);
  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401);
  const all = sql => env.DB.prepare(sql).bind(user.id).run().then(({ results }) => results);
  const [[profile], credits, reviews, payments, { results: essays }] = await Promise.all([
    all('SELECT email, created_at FROM users WHERE id = ?1'),
    all(`SELECT kind, source, credits, starts_at, coalesce(revoked_at, expires_at) AS expires_at,
      (SELECT COUNT(*) FROM spends WHERE grant_id = grants.id) AS used FROM grants WHERE user_id = ?1 ORDER BY starts_at`),
    all(`SELECT started_at, ended_at, words, state, code,
      (SELECT COUNT(*) FROM spends WHERE review_id = reviews.id) AS credits FROM reviews WHERE user_id = ?1 ORDER BY started_at`),
    all(`SELECT id, product, currency, total, tax, completed_at,
      (SELECT SUM(total) FROM adjustments WHERE payment_id = payments.id AND action = 'refund' AND status = 'approved') AS refunded
      FROM payments WHERE user_id = ?1 AND status = 'completed' ORDER BY completed_at`),
    cloudCopy(env).bind(user.id).run()
  ]);
  const time = value => value === null ? null : new Date(value).toISOString();
  const data = {
    exportedAt: time(Date.now()),
    account: { email: profile.email, createdAt: time(profile.created_at) },
    credits: credits.map(row => ({ kind: row.kind, source: row.source, total: row.credits, used: row.used, from: time(row.starts_at), until: time(row.expires_at) })),
    reviews: reviews.map(row => ({ startedAt: time(row.started_at), endedAt: time(row.ended_at), words: row.words, state: row.state, code: row.code, credits: row.credits })),
    payments: payments.map(row => ({ order: row.id, product: row.product, currency: row.currency, total: row.total / 100, tax: row.tax / 100,
      refunded: (row.refunded ?? 0) / 100, paidAt: time(row.completed_at) })),
    essays: essays.map(row => ({ updatedAt: time(row.updated_at), deletedAt: time(row.deleted_at), ...JSON.parse(row.body) }))
  };
  return new Response(JSON.stringify(data, null, 1), { headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'content-disposition': `attachment; filename="Swash-account-${data.exportedAt.slice(0, 10)}.json"`
  } });
}

export async function syncApi(request, env, url) {
  const action = url.pathname.slice('/api/sync'.length);
  const method = request.method;
  const routes = { '': ['GET', 'POST', 'DELETE'], '/start': ['POST'], '/deleted': ['GET'], '/recover': ['POST'] };
  if (!Object.hasOwn(routes, action)) return json({ code: 'invalid' }, 404);
  if (!routes[action].includes(method)) return json({ code: 'invalid' }, 405);
  if (method !== 'GET' && request.headers.get('origin') !== url.origin) return json({ code: 'invalid' }, 403);
  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401);

  // Erasing the cloud copy never depends on a plan.
  if (method === 'DELETE') {
    await env.DB.prepare('DELETE FROM libraries WHERE user_id = ?1').bind(user.id).run();
    return json({ erased: true });
  }
  const until = await proUntil(env, user.id);
  const now = Date.now();
  if (!until || until + KEEP <= now) return json({ code: 'pro_only' }, 402);
  if (method === 'GET') return action ? deleted(env, user.id) : pull(env, user.id, url);
  // After Pro ends the copy can still be read, but nothing new is stored.
  if (until <= now) return json({ code: 'pro_ended' }, 402);
  const { data, code } = await readJson(request, action ? 1000 : REQUEST_BYTES);
  if (code) return json({ code }, code === 'too_large' ? 413 : 400);
  if (action === '/start') {
    await env.DB.prepare(`INSERT INTO libraries (user_id, epoch, seq, created_at) VALUES (?1, ?2, 0, ?3)
      ON CONFLICT (user_id) DO NOTHING`).bind(user.id, crypto.randomUUID(), now).run();
    return json(await env.DB.prepare('SELECT epoch FROM libraries WHERE user_id = ?1').bind(user.id).first());
  }
  if (action === '/recover') return goodId(data.id) ? recover(env, user.id, data.id) : json({ code: 'invalid' }, 400);
  return push(env, user.id, data);
}

// Runs daily. Nothing here depends on someone signing in.
export async function cleanUp(env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM codes WHERE expires_at <= ?1 AND since <= ?2').bind(now, now - DAY / 24),
    env.DB.prepare('DELETE FROM bundles WHERE deleted_at <= ?1').bind(now - KEEP),
    env.DB.prepare(`DELETE FROM libraries WHERE NOT EXISTS (SELECT 1 FROM grants
      WHERE grants.user_id = libraries.user_id AND kind = 'pro' AND coalesce(revoked_at, expires_at) > ?1)`).bind(now - KEEP)
  ]);
}
