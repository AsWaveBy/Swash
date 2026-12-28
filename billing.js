// Buying, the billing pages and payment notifications. What the page says about a payment is never trusted.
import { currentUser } from './account.js';
import { json, readJson } from './http.js';
import { EVENTS, applyEvent, currentPlan, customerOf, openIssue } from './ledger.js';
import { PRODUCTS, checkoutFor, fromProvider, hasKey, internalDiscount, isInternal, matchesItem, paddle, productOf, signed } from './paddle.js';

const EVENT_BYTES = 512 * 1024;
const TEAM = 'hello@aswaveby.com';
const HOUR = 3600000;
const PAGE = 200;

const openOrder = (env, user, product) => env.DB.prepare(`SELECT id, internal FROM payments WHERE user_id = ?1 AND product = ?2 AND status = 'open'`)
  .bind(user, product).first();

function canOpen(env, order, user, product, shop) {
  return ['draft', 'ready'].includes(order?.status) && order.origin === 'api' && order.collection_mode === 'automatic'
    && order.custom_data?.user_id === user && !order.subscription_id
    && (!order.discount_id || (shop.mode === 'testers' && product === 'pack' && order.discount_id === internalDiscount(env)))
    && productOf(env, order.items?.[0]?.price?.id) === product && matchesItem(order, product);
}

// Report the stage of a failure without sharing a response body or account details.
function checkoutFailure(stage, status = null) {
  const code = status === 401 || status === 403 ? 'checkout_auth' : status ? stage : 'unavailable';
  console.warn('Paddle checkout', { stage, status, code });
  return json({ code }, 503);
}

// The order is created here, so the page can change neither the price nor whose it is.
async function checkout(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401);
  const shop = checkoutFor(env, user.email, request);
  if (!shop) return json({ code: 'closed' }, 403);
  const { data, code } = await readJson(request, 200);
  if (code) return json({ code: 'invalid' }, 400);
  // A payment link may resume an existing order, never start or replace one.
  const resume = Object.hasOwn(data, 'order');
  let linked;
  if (resume) {
    if (typeof data.order !== 'string' || !/^txn_[a-z\d]{26}$/.test(data.order)) return json({ code: 'invalid' }, 400);
    linked = await env.DB.prepare(`SELECT id, product, internal FROM payments WHERE id = ?1 AND user_id = ?2 AND status = 'open'`)
      .bind(data.order, user.id).first();
    if (!linked || (data.product !== undefined && data.product !== linked.product)) return json({ code: 'not_found' }, 404);
  }
  const product = linked?.product ?? data.product;
  if (typeof product !== 'string' || !Object.hasOwn(PRODUCTS, product)) return json({ code: 'invalid' }, 400);
  if (!Object.hasOwn(shop.prices, product)) return json({ code: 'closed' }, 403);
  if (product === 'pro' && await currentPlan(env, user.id)) return json({ code: 'has_pro' }, 409);

  const ready = order => json({ order, email: user.email });
  const open = linked ?? await openOrder(env, user.id, product);
  if (open) {
    if (shop.mode === 'testers' && !open.internal) return json({ code: 'invalid_order' }, 409);
    // Go on with an unfinished order, so that two tabs cannot pay twice.
    const { data: order, code: problem, status } = await paddle(env, 'GET', '/transactions/' + open.id);
    if (order?.id === open.id && canOpen(env, order, user.id, product, shop)) return ready(open.id);
    if (['paid', 'completed', 'billed'].includes(order?.status)) return json({ code: 'processing', order: open.id }, 409);
    if (!order && !(status === 404 && problem === 'not_found')) return checkoutFailure('checkout_read', status);
    if (resume || (order && order.status !== 'canceled')) return json({ code: 'invalid_order' }, 409);
    await env.DB.prepare(`UPDATE payments SET status = 'canceled' WHERE id = ?1 AND status = 'open'`).bind(open.id).run();
  }
  const { data: order, status } = await paddle(env, 'POST', '/transactions', {
    items: [{ price_id: shop.prices[product], quantity: 1 }], collection_mode: 'automatic', custom_data: { user_id: user.id }
  });
  if (!order) return checkoutFailure('checkout_create', status);
  if (!order.id || !canOpen(env, order, user.id, product, shop)) return checkoutFailure('checkout_mismatch', status);
  await env.DB.prepare(`INSERT INTO payments (id, user_id, product, status, internal, created_at, version)
    VALUES (?1, ?2, ?3, 'open', ?4, ?5, 0) ON CONFLICT DO NOTHING`)
    .bind(order.id, user.id, product, Number(isInternal(env, user.email)), Date.now()).run();
  // Another tab may have been first. Then both use its order.
  const kept = await openOrder(env, user.id, product);
  return kept ? ready(kept.id) : checkoutFailure('checkout_save', status);
}

// Whether a payment has reached the account. Only notifications can change the answer.
async function order(request, env, url) {
  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401);
  const row = await env.DB.prepare(`SELECT status, (SELECT revoked_at IS NULL FROM grants WHERE payment_id = payments.id) AS granted,
      EXISTS (SELECT 1 FROM billing_issues WHERE subject = payments.id AND resolved_at IS NULL) AS review
    FROM payments WHERE id = ?1 AND user_id = ?2`).bind(url.searchParams.get('id') ?? '', user.id).first();
  if (!row) return json({ code: 'not_found' }, 404);
  return json({ state: row.granted ? 'done' : row.review || row.status === 'completed' ? 'review' : 'waiting' });
}

function sorry(status) {
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Swash</title>'
    + '<body style="max-width:480px;margin:15vh auto;padding:0 24px;font:16px/1.6 system-ui,sans-serif">'
    + `<p>这个页面暂时打不开，请过几分钟再试。需要取消订阅或退款，也可以写信到 <a href="mailto:${TEAM}">${TEAM}</a>。</p>`
    + `<p>This page can’t be opened right now. Try again in a few minutes. To cancel or get a refund, you can also email <a href="mailto:${TEAM}">${TEAM}</a>.</p>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

// Opens the provider's own pages for canceling, changing a card and receipts. We never see card details.
// Works for every customer, even while checkout is closed.
async function portal(request, env, url) {
  const user = await currentUser(request, env);
  if (!user) return sorry(401);
  const plan = await currentPlan(env, user.id);
  const customer = await customerOf(env, user.id, plan);
  if (!customer) return sorry(404);
  const { data } = await paddle(env, 'POST', `/customers/${customer}/portal-sessions`, plan ? { subscription_ids: [plan.id] } : {});
  const links = data?.urls.subscriptions?.find(item => item.id === plan?.id);
  const to = { cancel: links?.cancel_subscription, card: links?.update_subscription_payment_method }[url.searchParams.get('to')] ?? data?.urls.general.overview;
  if (!to || !/^https:\/\/([\w-]+\.)+paddle\.com$/.test(new URL(to).origin)) return sorry(503);
  return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

// Ids and reasons only. The details are in the provider's dashboard.
const mail = (env, subject, lines) => env.EMAIL?.send({
  to: TEAM, from: { email: 'login@swash.aswaveby.com', name: 'Swash' }, subject, text: [...lines, '', '处理办法见运维文档的「付款」一节。'].join('\n')
});

async function tell(env, issues) {
  if (issues.length) await mail(env, `Swash 付款待核查：${issues.map(issue => issue.reason).join('、')}`, issues.map(issue => `${issue.reason}  ${issue.subject}`));
}

async function stop(env, subscription) {
  const { code } = await paddle(env, 'POST', `/subscriptions/${subscription}/cancel`, { effective_from: 'immediately' });
  if (!code || ['subscription_is_canceled_action_invalid', 'subscription_update_when_canceled'].includes(code)) return;
  await tell(env, await openIssue(env, { reason: 'cancel_failed', subject: subscription }));
}

// Answers 200 only once everything is stored. Any failure makes the provider deliver it again.
async function webhook(request, env, context) {
  if (!hasKey(env) || !env.PADDLE_WEBHOOK_SECRET) return json({ code: 'closed' }, 503);
  const known = await fromProvider(env, request.headers.get('cf-connecting-ip'));
  if (!known) return known === null ? json({ code: 'unavailable' }, 503) : json({ code: 'invalid' }, 403);
  if (Number(request.headers.get('content-length')) > EVENT_BYTES) return json({ code: 'too_large' }, 413);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > EVENT_BYTES) return json({ code: 'too_large' }, 413);
  if (!await signed(request.headers.get('paddle-signature'), body, env.PADDLE_WEBHOOK_SECRET)) return json({ code: 'invalid' }, 401);
  const { issues, cancel } = await applyEvent(env, JSON.parse(new TextDecoder().decode(body)));
  const after = Promise.all([tell(env, issues), cancel && stop(env, cancel)]).catch(() => {});
  if (context) context.waitUntil(after);
  else await after;
  return json({ received: true });
}

// Runs daily. Whatever the provider recorded but never got through to us is applied now, the same way as a notification.
// Going back a week also covers days when this check could not run. The last hour is left to normal delivery.
export async function checkEvents(env) {
  if (!hasKey(env)) return;
  const now = Date.now();
  const list = `/events?event_type=${EVENTS.join(',')}&from=${new Date(now - 7 * 24 * HOUR).toISOString()}&to=${new Date(now - HOUR).toISOString()}&order_by=id[ASC]&per_page=${PAGE}`;
  const missed = [];
  let page;
  let after = '';
  do {
    ({ data: page } = await paddle(env, 'GET', list + after));
    if (!page) return tell(env, await openIssue(env, { reason: 'check_failed', subject: 'events' }));
    const { results } = await env.DB.prepare('SELECT value FROM json_each(?1) WHERE value NOT IN (SELECT id FROM billing_events)')
      .bind(JSON.stringify(page.map(event => event.event_id))).run();
    const unknown = new Set(results.map(row => row.value));
    missed.push(...page.filter(event => unknown.has(event.event_id)));
    after = '&after=' + page.at(-1)?.event_id;
  } while (page.length === PAGE);
  await env.DB.prepare(`UPDATE billing_issues SET resolved_at = ?1 WHERE reason = 'check_failed' AND resolved_at IS NULL`).bind(now).run();

  const added = [];
  for (const event of missed) {
    try {
      const { issues, cancel } = await applyEvent(env, event);
      added.push(`${event.event_type}  ${event.data.id}`);
      await tell(env, issues);
      if (cancel) await stop(env, cancel);
    } catch {
      // One that can't be handled must not hold up the others.
      await tell(env, await openIssue(env, { reason: 'event_failed', subject: event.event_id }, event.event_id));
    }
  }
  if (added.length) await mail(env, `Swash 付款：每日核对补上 ${added.length} 条漏掉的通知`, added);
}

export async function billingApi(request, env, url, context) {
  const routes = { '/checkout': ['POST', checkout], '/order': ['GET', order], '/portal': ['GET', portal], '/webhook': ['POST', webhook] };
  const action = url.pathname.slice('/api/billing'.length);
  const [method, handle] = Object.hasOwn(routes, action) ? routes[action] : [];
  if (!handle || !env.DB) return json({ code: 'invalid' }, 404);
  if (request.method !== method) return json({ code: 'invalid' }, 405);
  if (handle === checkout && (url.search || request.headers.get('origin') !== url.origin)) return json({ code: 'invalid' }, 403);
  return handle(request, env, handle === webhook ? context : url);
}
