// Buying, the billing pages and payment notifications. What the page says about a payment is never trusted.
import { currentUser } from './account.js';
import { json, readJson } from './http.js';
import { applyEvent, currentPlan, openIssue } from './ledger.js';
import { PRODUCTS, checkoutFor, isInternal, paddle, signed } from './paddle.js';

const EVENT_BYTES = 512 * 1024;
const TEAM = 'hello@aswaveby.com';

const openOrder = (env, user, product) => env.DB.prepare(`SELECT id FROM payments WHERE user_id = ?1 AND product = ?2 AND status = 'open'`)
  .bind(user, product).first();

// The order is created here, so the page can change neither the price nor whose it is.
async function checkout(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401);
  const shop = checkoutFor(env, user.email);
  if (!shop) return json({ code: 'closed' }, 403);
  const { data, code } = await readJson(request, 200);
  if (code || !Object.hasOwn(PRODUCTS, data.product)) return json({ code: 'invalid' }, 400);
  const { product } = data;
  if (product === 'pro' && await currentPlan(env, user.id)) return json({ code: 'has_pro' }, 409);

  const ready = order => json({ order, email: user.email });
  const open = await openOrder(env, user.id, product);
  if (open) {
    // Go on with an unfinished order, so that two tabs cannot pay twice.
    const { data: order, code: problem } = await paddle(env, 'GET', '/transactions/' + open.id);
    if (['draft', 'ready'].includes(order?.status) && order.items[0].price.id === shop.prices[product]) return ready(open.id);
    if (['paid', 'completed', 'billed'].includes(order?.status)) return json({ code: 'processing', order: open.id }, 409);
    if (!order && problem !== 'not_found') return json({ code: 'unavailable' }, 503);
    await env.DB.prepare(`UPDATE payments SET status = 'canceled' WHERE id = ?1 AND status = 'open'`).bind(open.id).run();
  }
  const { data: order } = await paddle(env, 'POST', '/transactions', {
    items: [{ price_id: shop.prices[product], quantity: 1 }], collection_mode: 'automatic', custom_data: { user_id: user.id }
  });
  if (!order) return json({ code: 'unavailable' }, 503);
  await env.DB.prepare(`INSERT INTO payments (id, user_id, product, status, internal, created_at, version)
    VALUES (?1, ?2, ?3, 'open', ?4, ?5, 0) ON CONFLICT DO NOTHING`)
    .bind(order.id, user.id, product, Number(isInternal(env, user.email)), Date.now()).run();
  // Another tab may have been first. Then both use its order.
  const kept = await openOrder(env, user.id, product);
  return kept ? ready(kept.id) : json({ code: 'unavailable' }, 503);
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
  const customer = plan?.customer ?? (await env.DB.prepare(`SELECT customer_id FROM payments
    WHERE user_id = ?1 AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`).bind(user.id).first())?.customer_id;
  if (!customer) return sorry(404);
  const { data } = await paddle(env, 'POST', `/customers/${customer}/portal-sessions`, plan ? { subscription_ids: [plan.id] } : {});
  const links = data?.urls.subscriptions?.find(item => item.id === plan?.id);
  const to = { cancel: links?.cancel_subscription, card: links?.update_subscription_payment_method }[url.searchParams.get('to')] ?? data?.urls.general.overview;
  if (!to || !/^https:\/\/([\w-]+\.)+paddle\.com$/.test(new URL(to).origin)) return sorry(503);
  return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

// Ids and reasons only. The details are in the provider's dashboard.
async function tell(env, issues) {
  if (!issues.length) return;
  await env.EMAIL?.send({
    to: TEAM, from: { email: 'login@swash.aswaveby.com', name: 'Swash' },
    subject: `Swash 付款待核查：${issues.map(issue => issue.reason).join('、')}`,
    text: [...issues.map(issue => `${issue.reason}  ${issue.subject}`), '', '处理办法见运维文档的「付款」一节。'].join('\n')
  });
}

async function stop(env, subscription) {
  const { code } = await paddle(env, 'POST', `/subscriptions/${subscription}/cancel`, { effective_from: 'immediately' });
  if (!code || ['subscription_is_canceled_action_invalid', 'subscription_update_when_canceled'].includes(code)) return;
  await tell(env, await openIssue(env, { reason: 'cancel_failed', subject: subscription }));
}

// Answers 200 only once everything is stored. Any failure makes the provider deliver it again.
async function webhook(request, env, context) {
  if (!env.PADDLE_WEBHOOK_SECRET) return json({ code: 'closed' }, 503);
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

export async function billingApi(request, env, url, context) {
  const routes = { '/checkout': ['POST', checkout], '/order': ['GET', order], '/portal': ['GET', portal], '/webhook': ['POST', webhook] };
  const action = url.pathname.slice('/api/billing'.length);
  const [method, handle] = Object.hasOwn(routes, action) ? routes[action] : [];
  if (!handle || !env.DB) return json({ code: 'invalid' }, 404);
  if (request.method !== method) return json({ code: 'invalid' }, 405);
  if (handle === checkout && (url.search || request.headers.get('origin') !== url.origin)) return json({ code: 'invalid' }, 403);
  return handle(request, env, handle === webhook ? context : url);
}
