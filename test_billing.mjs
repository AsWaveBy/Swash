// Checkout, notifications and the ledger. Real SQLite and real signatures, a pretend provider, no network.
// Numbers in brackets refer to the sandbox test matrix.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { reserve, settle } from './credits.js';
import { addMonths } from './ledger.js';
import { creditsFor } from './public/limits.js';
import { memoryD1 } from './test_d1.mjs';
import worker from './worker.js';

const HOUR = 3600000;
const MINUTE = 60000;
const DAY = 86400000;
const SECRET = 'pdl_ntfset_test_secret';
const HOME = '203.0.113.7'; // where the pretend provider sends from
const PRO = 'pri_' + 'a'.repeat(26);
const PACK = 'pri_' + 'b'.repeat(26);
let now = Date.UTC(2027, 0, 15, 12);
Date.now = () => now;
const iso = (time, micros = '') => new Date(time).toISOString().replace('Z', micros + 'Z');
let count = 0;
const make = prefix => prefix + '_' + String(++count).padStart(26, '0');

function shop(settings = {}) {
  const { db, DB } = memoryD1();
  const mail = [];
  const env = { DB, EMAIL: { send: async message => { mail.push(message); } }, ACCOUNTS: 'on', ACCOUNT_SECRET: 'x'.repeat(32), ACCOUNT_TESTERS: 'ann@example.com, ben@example.com',
    CHECKOUT: 'testers', PADDLE_API_KEY: 'pdl_sdbx_apikey_1', PADDLE_WEBHOOK_SECRET: SECRET, PADDLE_CLIENT_TOKEN: 'test_abc123', PADDLE_PRICE_PRO: PRO, PADDLE_PRICE_PACK: PACK, ...settings };
  const cookies = {};
  for (const name of ['ann', 'ben', 'zoe']) {
    const token = createHash('sha256').update(name).digest('hex');
    db.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run(name, name + '@example.com', now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), name, now, now + 4000 * DAY);
    cookies[name] = '__Host-swash-session=' + token;
  }
  // The provider: remembers orders, and answers as its documentation describes.
  const orders = new Map();
  const calls = [];
  const provider = { down: false, events: [], ranges: [HOME + '/32'], lists: 0 };
  const base = env.PADDLE_API_KEY.startsWith('pdl_live_') ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com';
  globalThis.fetch = async (url, init) => {
    assert.ok(url.startsWith(base + '/'), 'only the side the key belongs to is ever called: ' + url);
    const path = url.slice(base.length);
    if (path === '/ips') {
      provider.lists++;
      assert.equal(init.headers, undefined, 'the key is not sent for a public list');
      return provider.down ? Response.json({}, { status: 500 }) : Response.json({ data: { ipv4_cidrs: provider.ranges } });
    }
    assert.equal(init.headers.authorization, 'Bearer ' + env.PADDLE_API_KEY);
    const body = init.body && JSON.parse(init.body);
    calls.push([init.method, path, body]);
    if (provider.down) throw new Error('down');
    const reply = (data, status = 200) => Response.json(data.code ? { error: data } : { data }, { status });
    if (provider.transactionReply && path.startsWith('/transactions')) return reply(...provider.transactionReply);
    if (path === '/transactions') {
      const order = { id: make('txn'), status: 'draft', origin: 'api', custom_data: body.custom_data, currency_code: 'USD',
        collection_mode: body.collection_mode, items: body.items.map(({ price_id, quantity }) => ({ price: price(price_id, price_id === PRO ? 699 : 990), quantity })) };
      orders.set(order.id, order);
      return reply(order, 201);
    }
    const [, order] = path.match(/^\/transactions\/(\w+)$/) ?? [];
    if (order) return orders.has(order) ? reply(orders.get(order)) : reply({ code: 'not_found' }, 404);
    if (/portal-sessions$/.test(path)) {
      const page = action => 'https://sandbox-customer-portal.paddle.com/cpl_1?action=' + action;
      return reply({ urls: { general: { overview: page('overview') }, subscriptions: (body.subscription_ids ?? []).map(id => ({ id,
        cancel_subscription: page('cancel_subscription'), update_subscription_payment_method: page('card') })) } }, 201);
    }
    if (path.startsWith('/events?')) {
      const query = new URL(url).searchParams;
      const types = query.get('event_type').split(',');
      const within = provider.events.filter(item => types.includes(item.event_type) && item.occurred_at >= query.get('from') && item.occurred_at < query.get('to'))
        .sort((a, b) => a.event_id < b.event_id ? -1 : 1).filter(item => item.event_id > (query.get('after') ?? ''));
      return reply(within.slice(0, Number(query.get('per_page'))));
    }
    if (/^\/subscriptions\/\w+\/cancel$/.test(path)) return reply({ id: path.split('/')[2], status: 'canceled' });
    throw new Error('unexpected ' + path);
  };
  const call = async (name, method, path, body, headers = {}) => {
    const response = await worker.fetch(new Request('https://swash.test' + path, { method, body: body && JSON.stringify(body),
      headers: { ...(name && { cookie: cookies[name] }), origin: 'https://swash.test', 'content-type': 'application/json', ...headers } }), env);
    return { status: response.status, headers: response.headers, ...(response.headers.get('content-type')?.includes('json') ? await response.json() : { text: await response.text() }) };
  };
  const deliver = async (event, { secret = SECRET, at = now, change = text => text, header, ip = HOME } = {}) => {
    const text = JSON.stringify(event);
    const ts = Math.floor(at / 1000);
    const h1 = createHmac('sha256', secret).update(`${ts}:${text}`).digest('hex');
    const response = await worker.fetch(new Request('https://swash.test/api/billing/webhook', { method: 'POST', body: change(text),
      headers: { 'content-type': 'application/json', 'paddle-signature': header ?? `ts=${ts};h1=${h1}`, ...(ip && { 'cf-connecting-ip': ip }) } }), env);
    return response.status;
  };
  const all = (sql, ...args) => db.prepare(sql).all(...args).map(row => ({ ...row }));
  return {
    db, env, mail, orders, calls, provider, call, deliver, all,
    buy: (name, product) => call(name, 'POST', '/api/billing/checkout', { product }, { 'X-Swash-Checkout': 'public' }),
    account: name => call(name, 'GET', '/api/account', undefined, { 'X-Swash-Checkout': 'public' }),
    left: async name => (await call(name, 'GET', '/api/account')).credits.map(item => [item.kind, item.left]),
    issues: () => all('SELECT reason, subject FROM billing_issues WHERE resolved_at IS NULL ORDER BY created_at, reason'),
    outcome: event => all('SELECT outcome FROM billing_events WHERE id = ?', event.event_id)[0]?.outcome,
    spend: async (name, words = 100) => {
      const id = crypto.randomUUID();
      const result = await reserve(env, name, { id, words, credits: creditsFor(words) });
      if (!result.code) await settle(env, id);
      return result.code ?? 'ok';
    }
  };
}

// ---- Notifications with the fields the documentation lists.
const event = (type, data, at = now) => ({ event_id: make('evt'), event_type: type, occurred_at: iso(at, '123'), notification_id: make('ntf'), data });
const price = (id, amount) => ({ id, unit_price: { amount: String(amount), currency_code: 'USD' }, tax_mode: 'account_setting', quantity: { minimum: 1, maximum: 1 } });
const items = product => [{ price: product === 'pro' ? price(PRO, 699) : price(PACK, 990), quantity: 1, proration: null }];
function transaction(type, { id = make('txn'), user, product = 'pack', subscription = null, period = null, origin = 'api', status = 'completed', tax = 58, at = now, customer = 'ctm_1', ...rest }) {
  const amount = product === 'pro' ? 699 : 990;
  return event(type, { id, status, origin, customer_id: customer, custom_data: user === undefined ? null : { user_id: user }, subscription_id: subscription, currency_code: 'USD',
    collection_mode: 'automatic', items: items(product), billing_period: period && { starts_at: iso(period[0]), ends_at: iso(period[1]) }, billed_at: iso(at - 1000),
    details: { totals: { subtotal: String(amount), discount: '0', tax: String(tax), total: String(amount + tax), fee: status === 'completed' ? '88' : null } },
    payments: [{ method_details: { type: 'card', card: { last4: '4242', cardholder_name: 'Private Name' } } }], ...rest }, at);
}
const subscription = (type, { id, user, status = 'active', period, transaction: order, change = null, at = now, started = period?.[0] ?? now }) => event(type, {
  id, status, customer_id: 'ctm_1', custom_data: user === undefined ? null : { user_id: user }, items: items('pro'), currency_code: 'USD',
  current_billing_period: period ? { starts_at: iso(period[0]), ends_at: iso(period[1]) } : null, next_billed_at: status === 'active' && !change ? iso(period[1]) : null,
  scheduled_change: change, started_at: iso(started), created_at: iso(started), canceled_at: status === 'canceled' ? iso(at) : null, ...(order && { transaction_id: order }) }, at);
const adjustment = (type, { id = make('adj'), order, sub = null, action = 'refund', status = 'pending_approval', total, tax = 58, at = now, kind = 'full', parts }) => event(type, {
  id, transaction_id: order, subscription_id: sub, customer_id: 'ctm_1', action, status, type: kind, currency_code: 'USD', items: [{ type: parts ?? kind }], created_at: iso(at),
  totals: { subtotal: String(total - tax), tax: String(tax), total: String(total), fee: '0', retained_fee: '88', earnings: '0', currency_code: 'USD' },
  payout_totals: { chargeback_fee: { amount: action === 'chargeback' ? '1500' : '0' } } }, at);

const month = start => [start, addMonths(start, 1)];
// A whole first purchase of Pro, as the provider reports it.
async function subscribe(site, name, { at = now } = {}) {
  const { order } = await site.buy(name, 'pro');
  assert.ok(order, 'an order was made');
  const sub = make('sub');
  const period = month(at);
  const created = subscription('subscription.created', { id: sub, user: name, period, transaction: order, at });
  const paid = transaction('transaction.completed', { id: order, user: name, product: 'pro', subscription: sub, period, at });
  assert.deepEqual([await site.deliver(created), await site.deliver(paid)], [200, 200]);
  site.orders.get(order).status = 'completed';
  return { order, sub, period, created, paid };
}
async function buyPack(site, name, { at = now } = {}) {
  const { order } = await site.buy(name, 'pack');
  const paid = transaction('transaction.completed', { id: order, user: name, at });
  assert.equal(await site.deliver(paid), 200);
  site.orders.get(order).status = 'completed';
  return { order, paid };
}

// [1] Pro: 40 credits, once, whatever is repeated. The page's word counts for nothing.
{
  const site = shop();
  const started = await site.buy('ann', 'pro');
  assert.deepEqual([started.status, started.email, site.calls[0]], [200, 'ann@example.com',
    ['POST', '/transactions', { items: [{ price_id: PRO, quantity: 1 }], collection_mode: 'automatic', custom_data: { user_id: 'ann' } }]]);
  assert.deepEqual([await site.left('ann'), (await site.call('ann', 'GET', '/api/billing/order?id=' + started.order)).state], [[], 'waiting'], 'nothing before the notification');
  const { order, created, paid, period } = await subscribe(site, 'ann');
  assert.equal(order, started.order, 'an unfinished order is used again');
  assert.deepEqual(await site.left('ann'), [['pro', 40]]);
  assert.equal((await site.call('ann', 'GET', '/api/billing/order?id=' + order)).state, 'done');
  assert.equal((await site.call('ben', 'GET', '/api/billing/order?id=' + order)).status, 404, 'orders are private');
  const account = await site.account('ann');
  assert.deepEqual([account.plan, account.pro > now, account.credits[0].until], [{ status: 'active', renewsAt: period[1], cancelAt: null }, true, period[1]]);
  await site.spend('ann');
  for (let i = 0; i < 3; i++) assert.deepEqual([await site.deliver(paid), await site.deliver(created)], [200, 200]);
  await Promise.all([1, 2, 3].map(() => site.deliver({ ...paid, event_id: make('evt') })));
  assert.deepEqual([await site.left('ann'), site.all('SELECT count(*) AS n FROM grants')[0].n], [[['pro', 39]], 1]);
  const [row] = site.all('SELECT * FROM payments');
  assert.deepEqual([row.user_id, row.product, row.status, row.subtotal, row.tax, row.total, row.fee, row.currency, row.internal, row.customer_id], ['ann', 'pro', 'completed', 699, 58, 757, 88, 'USD', 1, 'ctm_1']);
  const stored = JSON.stringify(['payments', 'billing_events', 'subscriptions', 'grants'].map(name => site.all('SELECT * FROM ' + name)));
  assert.ok(!stored.includes('4242') && !stored.includes('Private Name'), 'no card details are kept');
  assert.deepEqual([site.issues(), site.mail.length], [[], 0]);
}

// [2] Packs stack. Each lasts 12 months, and the one that ends first is used first.
{
  const site = shop();
  await buyPack(site, 'ann');
  const first = now;
  now += 40 * DAY;
  const { paid } = await buyPack(site, 'ann');
  await site.deliver(paid);
  const { credits } = await site.account('ann');
  assert.deepEqual(credits.map(item => [item.kind, item.total, item.left, item.until]), [['pack', 30, 30, addMonths(first - 1000, 12)], ['pack', 30, 30, addMonths(now - 1000, 12)]]);
  for (let i = 0; i < 31; i++) assert.equal(await site.spend('ann'), 'ok');
  assert.deepEqual(await site.left('ann'), [['pack', 0], ['pack', 29]]);
  now = addMonths(now, 12) + DAY;
  assert.deepEqual([await site.left('ann'), await site.spend('ann')], [[], 'no_credits'], 'a year later it is over');
}

// [3] Pro goes first, then packs. Canceling keeps Pro to the end of the period, and packs beyond it.
{
  const site = shop();
  await buyPack(site, 'ann');
  now += MINUTE;
  const { sub, period } = await subscribe(site, 'ann');
  await site.spend('ann');
  assert.deepEqual(await site.left('ann'), [['pro', 39], ['pack', 30]]);
  now += 3 * DAY;
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', period, change: { action: 'cancel', effective_at: iso(period[1]) } }));
  assert.deepEqual([(await site.account('ann')).plan, await site.left('ann')], [{ status: 'active', renewsAt: null, cancelAt: period[1] }, [['pro', 39], ['pack', 30]]]);
  assert.equal((await site.buy('ann', 'pro')).code, 'has_pro', 'it can be resumed on the billing page instead');
  for (let i = 0; i < 39; i++) { now += 1000; await site.spend('ann'); }
  now += DAY;
  await site.spend('ann');
  assert.deepEqual(await site.left('ann'), [['pro', 0], ['pack', 29]]);
  now = period[1] + MINUTE;
  assert.equal((await site.account('ann')).pro, period[1], 'no extra day once it is canceled');
  await site.deliver(subscription('subscription.canceled', { id: sub, user: 'ann', status: 'canceled' }));
  const account = await site.account('ann');
  assert.deepEqual([account.plan, account.pro, account.credits.map(item => [item.kind, item.left]), await site.spend('ann')], [undefined, period[1], [['pack', 29]], 'ok']);
  assert.equal((await site.buy('ann', 'pro')).status, 200, 'Pro can be bought again');

  // Canceled at once from the dashboard, without a refund: what was paid for stays.
  const { sub: other, period: rest } = await subscribe(site, 'ben');
  now += DAY;
  await site.deliver(subscription('subscription.canceled', { id: other, user: 'ben', status: 'canceled' }));
  assert.deepEqual([await site.left('ben'), (await site.account('ben')).pro], [[['pro', 40]], rest[1]]);
}

// [4] A declined card or failed 3DS grants nothing, and the same order can still be paid.
{
  const site = shop();
  const { order } = await site.buy('ann', 'pro');
  site.orders.get(order).status = 'ready';
  await site.deliver(transaction('transaction.payment_failed', { id: order, user: 'ann', product: 'pro', status: 'ready' }));
  assert.deepEqual([await site.left('ann'), site.all('SELECT status, failed_at FROM payments'), site.issues()], [[], [{ status: 'open', failed_at: now }], []]);
  assert.equal((await site.call('ann', 'GET', '/api/billing/order?id=' + order)).state, 'waiting');
  now += MINUTE;
  assert.equal((await subscribe(site, 'ann')).order, order);
  assert.deepEqual(await site.left('ann'), [['pro', 40]]);
}

// [5] A renewal starts again at 40. A failed one grants nothing, and what else happens is a setting.
{
  const site = shop();
  const { sub, period } = await subscribe(site, 'ann');
  for (let i = 0; i < 7; i++) await site.spend('ann');
  now = period[1] + 5 * MINUTE;
  const second = month(period[1]);
  assert.ok((await site.account('ann')).pro > now, 'no gap while the renewal is being charged');
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', period: second, started: period[0] }));
  assert.deepEqual(await site.left('ann'), [], 'a new period alone brings no credits');
  await site.deliver(transaction('transaction.completed', { user: 'ann', product: 'pro', subscription: sub, period: second, origin: 'subscription_recurring' }));
  assert.deepEqual(await site.left('ann'), [['pro', 40]], 'the 33 left over are gone');

  now = second[1] + 5 * MINUTE;
  const third = month(second[1]);
  const renewal = make('txn');
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', period: third, started: period[0] }));
  await site.deliver(transaction('transaction.payment_failed', { id: renewal, user: 'ann', product: 'pro', subscription: sub, period: third, origin: 'subscription_recurring', status: 'past_due', at: now + 1 }));
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', status: 'past_due', period: third, started: period[0], at: now + 2 }));
  now += MINUTE;
  site.env.PAST_DUE_DAYS = '0';
  const strict = await site.account('ann');
  assert.deepEqual([strict.plan.status, strict.credits, strict.pro <= now], ['past_due', [], true], 'with 0 days Pro stops at once');
  assert.equal((await site.buy('ann', 'pro')).code, 'has_pro');
  delete site.env.PAST_DUE_DAYS;
  now += 6 * DAY;
  const lenient = await site.account('ann');
  assert.deepEqual([lenient.pro > now, lenient.credits], [true, []], 'by default sync goes on for 7 days, without new credits');
  now += 2 * DAY;
  assert.ok((await site.account('ann')).pro <= now);
  // The card works again: the same transaction completes.
  await site.deliver(transaction('transaction.completed', { id: renewal, user: 'ann', product: 'pro', subscription: sub, period: third, origin: 'subscription_recurring' }));
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', period: third, started: period[0], at: now + 1 }));
  const back = await site.account('ann');
  assert.deepEqual([back.plan.status, back.credits.map(item => [item.left, item.until]), back.pro > now], ['active', [[40, third[1]]], true]);
  assert.equal(site.all('SELECT past_due_at FROM subscriptions')[0].past_due_at, null);
  assert.deepEqual(site.issues(), []);

  // Brought forward to test renewals: the old period ends when the new one starts.
  const early = month(now + DAY);
  now = early[0] + MINUTE;
  await site.deliver(transaction('transaction.completed', { user: 'ann', product: 'pro', subscription: sub, period: early, origin: 'subscription_recurring' }));
  assert.deepEqual(await site.left('ann'), [['pro', 40]]);

  // The same when the early renewal can't be charged. Packs stay.
  await site.deliver(transaction('transaction.completed', { user: 'ann', product: 'pack' }));
  const unpaid = month(now + DAY);
  now = unpaid[0] + MINUTE;
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', status: 'past_due', period: unpaid, started: period[0] }));
  assert.deepEqual(await site.left('ann'), [['pack', 30]]);
}

// [6] A full refund ends the credits at once and stops the plan. The ledger keeps every amount.
{
  const site = shop();
  const { order, sub } = await subscribe(site, 'ann');
  const pack = await buyPack(site, 'ann');
  now += 2 * DAY;
  await site.spend('ann');
  const refund = make('adj');
  await site.deliver(adjustment('adjustment.created', { id: refund, order, sub, total: 757 }));
  assert.deepEqual([await site.left('ann'), (await site.account('ann')).pro], [[['pack', 30]], now], 'it ends when the refund is requested');
  assert.ok(!site.calls.some(([, path]) => path.includes('/cancel')), 'the plan is only stopped once the refund is approved');
  now += 10 * MINUTE;
  await site.deliver(adjustment('adjustment.updated', { id: refund, order, sub, total: 757, status: 'approved' }));
  assert.deepEqual(site.calls.at(-1), ['POST', `/subscriptions/${sub}/cancel`, { effective_from: 'immediately' }]);
  await site.deliver(subscription('subscription.canceled', { id: sub, user: 'ann', status: 'canceled' }));
  assert.equal((await site.account('ann')).pro, now - 10 * MINUTE);
  await site.deliver(adjustment('adjustment.created', { order: pack.order, total: 1048, status: 'approved' }));
  assert.deepEqual([await site.left('ann'), await site.spend('ann'), site.issues()], [[], 'no_credits', []]);
  assert.deepEqual(site.all('SELECT payment_id, action, status, total, tax, retained_fee, currency FROM adjustments ORDER BY total'), [
    { payment_id: order, action: 'refund', status: 'approved', total: 757, tax: 58, retained_fee: 88, currency: 'USD' },
    { payment_id: pack.order, action: 'refund', status: 'approved', total: 1048, tax: 58, retained_fee: 88, currency: 'USD' }]);
  const file = await site.call('ann', 'GET', '/api/account/export');
  assert.deepEqual(file.payments.map(item => [item.product, item.total, item.refunded]), [['pro', 7.57, 7.57], ['pack', 10.48, 10.48]]);
  assert.equal((await site.buy('ann', 'pro')).status, 200);
}
{
  // Rejected: the credits come back, and someone is told. Partial: nothing ends. Tax only: nothing to look at.
  const site = shop();
  const { order } = await buyPack(site, 'ann');
  const refund = make('adj');
  await site.deliver(adjustment('adjustment.created', { id: refund, order, total: 1048 }));
  assert.deepEqual(await site.left('ann'), []);
  now += MINUTE;
  await site.deliver(adjustment('adjustment.updated', { id: refund, order, total: 1048, status: 'rejected' }));
  assert.deepEqual([await site.left('ann'), site.issues()], [[['pack', 30]], [{ reason: 'refund_rejected', subject: order }]]);
  await site.deliver(adjustment('adjustment.created', { order, total: 58, tax: 58, status: 'approved', kind: 'partial', parts: 'tax' }));
  assert.equal(site.issues().length, 1);
  await site.deliver(adjustment('adjustment.created', { order, total: 300, tax: 0, status: 'approved', kind: 'partial' }));
  assert.deepEqual([await site.left('ann'), site.issues().map(item => item.reason)], [[['pack', 30]], ['partial_refund', 'refund_rejected']]);
  // The rest follows. Together they are the whole payment.
  await site.deliver(adjustment('adjustment.created', { order, total: 690, tax: 0, status: 'approved', kind: 'partial' }));
  assert.deepEqual(await site.left('ann'), []);
}
{
  // The refund arrives before the payment. A chargeback also marks the account, and winning it gives the credits back.
  const site = shop();
  const { order } = await site.buy('ann', 'pack');
  await site.deliver(adjustment('adjustment.created', { order, total: 1048, status: 'approved', at: now + 1000 }));
  await site.deliver(transaction('transaction.completed', { id: order, user: 'ann' }));
  assert.deepEqual(await site.left('ann'), []);
  site.orders.get(order).status = 'completed';
  const other = await buyPack(site, 'ann');
  await site.deliver(adjustment('adjustment.created', { order: other.order, action: 'chargeback', total: 1048, status: 'approved' }));
  assert.deepEqual([await site.left('ann'), site.all("SELECT disputed_at FROM users WHERE id = 'ann'")[0].disputed_at, site.issues()], [[], now, [{ reason: 'chargeback', subject: other.order }]]);
  assert.equal(site.all("SELECT chargeback_fee FROM adjustments WHERE action = 'chargeback'")[0].chargeback_fee, 1500);
  assert.deepEqual([site.mail.length, site.mail[0].to, /chargeback/.test(site.mail[0].text), site.mail[0].text.includes('@example.com')], [1, 'hello@aswaveby.com', true, false]);
  await site.deliver(adjustment('adjustment.created', { order: other.order, action: 'chargeback_reverse', total: 1048, status: 'approved' }));
  assert.deepEqual(await site.left('ann'), [['pack', 30]]);
}
{
  // The refunded plan cannot be stopped automatically: a person is told. A refund for an old period stops nothing.
  const site = shop();
  const { order, sub, period } = await subscribe(site, 'ann');
  site.provider.down = true;
  await site.deliver(adjustment('adjustment.created', { order, sub, total: 757, status: 'approved' }));
  assert.deepEqual(site.issues(), [{ reason: 'cancel_failed', subject: sub }]);
  const later = shop();
  const plan = await subscribe(later, 'ann');
  now = plan.period[1] + MINUTE;
  await later.deliver(transaction('transaction.completed', { user: 'ann', product: 'pro', subscription: plan.sub, period: month(plan.period[1]), origin: 'subscription_recurring' }));
  await later.deliver(adjustment('adjustment.created', { order: plan.order, sub: plan.sub, total: 757, status: 'approved' }));
  assert.deepEqual([await later.left('ann'), later.calls.some(([, path]) => path.includes('/cancel'))], [[['pro', 40]], false]);
  assert.ok(period);
}

// [7] The email typed at checkout does not matter. A payment that names nobody we know waits for a person.
{
  const site = shop();
  const { order } = await site.buy('ann', 'pack');
  await site.deliver(transaction('transaction.completed', { id: order, user: 'ann', customer: 'ctm_of_someone_elses_email' }));
  assert.deepEqual([await site.left('ann'), await site.left('zoe')], [[['pack', 30]], []]);
  const stray = transaction('transaction.completed', { user: 'nobody' });
  const empty = transaction('transaction.completed', {});
  const mine = await site.buy('ben', 'pack');
  const swapped = transaction('transaction.completed', { id: mine.order, user: 'zoe' });
  for (const item of [stray, empty, swapped]) assert.equal(await site.deliver(item), 200, 'delivered, so it is not sent for ever');
  assert.deepEqual(site.issues().sort((a, b) => a.subject < b.subject ? -1 : 1), [{ reason: 'unknown_user', subject: stray.data.id }, { reason: 'unknown_user', subject: empty.data.id },
    { reason: 'user_mismatch', subject: mine.order }].sort((a, b) => a.subject < b.subject ? -1 : 1));
  assert.deepEqual([await site.left('ben'), await site.left('zoe'), site.mail.length], [[], [], 3]);
  assert.equal((await site.call('ben', 'GET', '/api/billing/order?id=' + mine.order)).state, 'review', 'the buyer is told it is being checked');
  await site.deliver(stray);
  assert.equal(site.mail.length, 3, 'one email per problem');
  // Once the cause is fixed, delivering it again finishes the job.
  site.db.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run('nobody', 'late@example.com', now);
  await site.deliver(stray);
  assert.deepEqual([site.issues().length, site.all("SELECT credits FROM grants WHERE user_id = 'nobody'"), site.outcome(stray)], [2, [{ credits: 30 }], 'applied']);
}

// Only our two prices, one of each, for the full amount in US dollars. Tax may be added or included.
{
  const site = shop();
  const base = () => transaction('transaction.completed', { user: 'ann' });
  const totals = (subtotal, tax, discount = 0) => ({ totals: { subtotal: String(subtotal), tax: String(tax), discount: String(discount), total: String(subtotal + tax - discount), fee: '88' } });
  for (const [change, reason] of [
    [data => { data.items[0].price.id = 'pri_' + 'c'.repeat(26); }, 'unknown_price'],
    [data => { data.items.push(data.items[0]); }, 'unknown_price'],
    [data => { data.items[0].quantity = 2; data.details = totals(1980, 0); }, 'wrong_amount'],
    [data => { data.currency_code = 'EUR'; }, 'wrong_amount'],
    [data => { data.items[0].price.unit_price.amount = '100'; data.details = totals(100, 0); }, 'wrong_amount'],
    [data => { data.items[0].price.unit_price.amount = '100'; }, 'wrong_amount'],
    [data => { data.details = totals(990, 0, 500); }, 'wrong_amount'],
    [data => { data.details = totals(100, 0); }, 'wrong_amount']
  ]) {
    const item = base();
    change(item.data);
    await site.deliver(item);
    assert.deepEqual(site.issues().at(-1) && site.all('SELECT reason FROM billing_issues WHERE subject = ?', item.data.id), [{ reason }]);
  }
  assert.deepEqual([await site.left('ann'), site.mail.length], [[], 8]);
  const included = base();
  included.data.details = totals(900, 90);
  await site.deliver(included);
  const card = transaction('transaction.completed', { user: 'ann', product: 'pro', origin: 'subscription_payment_method_change' });
  await site.deliver(card);
  assert.deepEqual([await site.left('ann'), site.outcome(card), site.mail.length], [[['pack', 30]], 'ignored', 8]);
}

// [8] One plan per account, tester-only sandbox and nothing without signing in.
{
  const site = shop();
  assert.equal((await site.buy(null, 'pro')).status, 401);
  assert.deepEqual([(await site.buy('zoe', 'pro')).code, (await site.account('zoe')).checkout, (await site.account(null)).checkout], ['closed', undefined, undefined]);
  assert.equal((await site.account('ann')).checkout, 'test_abc123');
  assert.deepEqual((await site.account('ann')).checkoutProducts, ['pro', 'pack']);
  assert.equal((await site.call('ann', 'POST', '/api/billing/checkout', { product: 'pro' }, { origin: 'https://evil.test' })).status, 403);
  for (const body of [{ product: 'free' }, { product: 'constructor' }, {}]) assert.equal((await site.call('ann', 'POST', '/api/billing/checkout', body)).status, 400);
  const tabs = await Promise.all([site.buy('ann', 'pro'), site.buy('ann', 'pro'), site.buy('ann', 'pro')]);
  assert.equal(new Set(tabs.map(item => item.order)).size, 1, 'every tab gets the same order');
  site.orders.get(tabs[0].order).status = 'completed';
  assert.deepEqual([(await site.buy('ann', 'pro')).code, (await site.buy('ann', 'pack')).status], ['processing', 200], 'paid, but the notification is late');
  await subscribe(site, 'ben');
  assert.deepEqual([(await site.buy('ben', 'pro')).status, (await site.buy('ben', 'pro')).code, (await site.buy('ben', 'pack')).status], [409, 'has_pro', 200]);
  // A second plan made some other way is paid for, so a person decides.
  const extra = transaction('transaction.completed', { user: 'ben', product: 'pro', subscription: make('sub'), period: month(now), at: now + 1000 });
  await site.deliver(extra);
  assert.deepEqual([await site.left('ben'), site.issues()], [[['pro', 40]], [{ reason: 'duplicate_subscription', subject: extra.data.id }]]);
  site.orders.delete((await site.buy('ben', 'pack')).order);
  assert.equal((await site.buy('ben', 'pack')).status, 200, 'an order that vanished is replaced');
  site.provider.down = true;
  assert.deepEqual([(await site.buy('ben', 'pack')).status, (await site.buy('ann', 'pack')).code], [503, 'unavailable']);
  for (const settings of [{ CHECKOUT: 'on' }, { CHECKOUT: undefined }, { PADDLE_API_KEY: 'pdl_live_apikey_1' }, { PADDLE_CLIENT_TOKEN: 'live_abc' }, { PADDLE_WEBHOOK_SECRET: '' }, { PADDLE_PRICE_PRO: '' }, { PADDLE_PRICE_PACK: PRO }]) {
    const closed = shop(settings);
    assert.deepEqual([(await closed.account('ann')).checkout, (await closed.buy('ann', 'pro')).code, closed.calls.length], [undefined, 'closed', 0], JSON.stringify(settings));
  }
}

// [9] Out of order, repeated, forged or too old.
{
  const site = shop();
  const { order } = await site.buy('ann', 'pro');
  const sub = make('sub');
  const period = month(now);
  const list = [
    subscription('subscription.created', { id: sub, user: 'ann', period, transaction: order, at: now }),
    transaction('transaction.payment_failed', { id: order, user: 'ann', product: 'pro', status: 'ready', at: now - 5000 }),
    transaction('transaction.completed', { id: order, user: 'ann', product: 'pro', subscription: sub, period, at: now + 1000 }),
    subscription('subscription.updated', { id: sub, user: 'ann', period, change: { action: 'cancel', effective_at: iso(period[1]) }, at: now + 2000 }),
    subscription('subscription.canceled', { id: sub, user: 'ann', status: 'canceled', at: now + 3000, started: period[0] })
  ];
  const finish = async (name, order2) => {
    const other = shop();
    // The orders of this account exist beforehand, as after a real checkout.
    other.db.prepare("INSERT INTO payments (id, user_id, product, status, internal, created_at, version) VALUES (?, 'ann', 'pro', 'open', 1, ?, 0)").run(order, now);
    for (const item of order2) assert.equal(await other.deliver(item), 200);
    return JSON.stringify([other.all('SELECT status, renews_at, cancel_at, canceled_at FROM subscriptions'), other.all('SELECT status, total FROM payments'), other.all('SELECT kind, credits, starts_at, expires_at, revoked_at FROM grants'), other.issues()]);
  };
  const expected = await finish('in order', [list[1], list[0], ...list.slice(2)]);
  assert.match(expected, /"canceled".*"completed".*"credits":40/);
  let seed = 7;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (let round = 0; round < 60; round++) {
    const mixed = [...list, ...list].map(item => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
    assert.equal(await finish(round, mixed), expected, 'the end is the same in any order');
  }
  for (const item of [list[4], list[3], list[0]]) await site.deliver(item);
  assert.deepEqual([site.outcome(list[4]), site.outcome(list[3]), site.outcome(list[0])], ['applied', 'stale', 'stale']);
  assert.equal(site.all('SELECT status FROM subscriptions')[0].status, 'canceled', 'canceled stays canceled');

  // Older news never replaces newer, and nothing revives a canceled plan.
  const status = () => site.all("SELECT status, cancel_at IS NOT NULL AS ends FROM subscriptions WHERE id = ?", other)[0];
  const other = make('sub');
  const update = (at, extra = {}) => site.deliver(subscription('subscription.updated', { id: other, user: 'ben', period, at, ...extra }));
  await update(now + 5000, { status: 'past_due' });
  await update(now + 4000);
  assert.deepEqual(status(), { status: 'past_due', ends: 0 });
  await update(now + 6000, { change: { action: 'cancel', effective_at: iso(period[1]) } });
  await update(now + 5500);
  assert.deepEqual(status(), { status: 'active', ends: 1 });
  await update(now + 7000, { status: 'canceled' });
  await update(now + 8000);
  assert.equal(status().status, 'canceled');

  // A repeated event is not even looked at again. A second payment for one period adds nothing, and a person is told.
  const pro = shop();
  const plan = await subscribe(pro, 'ann');
  const received = () => pro.all('SELECT received_at FROM billing_events WHERE id = ?', plan.paid.event_id)[0].received_at;
  const first = received();
  now += MINUTE;
  await pro.deliver(plan.paid);
  assert.equal(received(), first);
  const again = transaction('transaction.completed', { user: 'ann', product: 'pro', subscription: plan.sub, period: plan.period });
  await pro.deliver(again);
  assert.deepEqual([await pro.left('ann'), pro.issues()], [[['pro', 40]], [{ reason: 'duplicate_period', subject: again.data.id }]]);

  const forged = transaction('transaction.completed', { user: 'ann' });
  for (const options of [{ secret: 'other' }, { at: now - 5 * MINUTE }, { at: now + 5 * MINUTE }, { change: text => text.replace('"990"', '"991"') }, { change: text => text + ' ' }, { header: '' }, { header: 'ts=1;h1=zz' }, { header: `ts=${Math.floor(now / 1000)}` }]) {
    assert.equal(await site.deliver(forged, options), 401);
  }
  assert.deepEqual([site.outcome(forged), await site.left('ann')], [undefined, []]);
  const text = JSON.stringify(forged);
  const ts = Math.floor(now / 1000);
  const good = createHmac('sha256', SECRET).update(`${ts}:${text}`).digest('hex');
  assert.equal(await site.deliver(forged, { header: `ts=${ts};h1=${'0'.repeat(64)};h1=${good}` }), 200, 'either signature will do while a secret is replaced');
  assert.equal(await site.deliver(event('customer.created', { id: 'ctm_1' })), 200);
  // Nothing is confirmed until it is stored.
  const { batch } = site.env.DB;
  const next = transaction('transaction.completed', { user: 'ben' });
  site.env.DB.batch = async () => { throw new Error('down'); };
  assert.equal(await site.deliver(next), 503);
  site.env.DB.batch = batch;
  assert.deepEqual([await site.deliver(next), await site.left('ben')], [200, [['pack', 30]]]);
}

// The daily check finds what never arrived, and changes nothing when all is well.
{
  const site = shop();
  const check = () => worker.scheduled({}, site.env);
  const lost = item => { site.provider.events.push(item); return item; };
  const { order } = await site.buy('ann', 'pro');
  const sub = make('sub');
  const period = month(now);
  lost(subscription('subscription.created', { id: sub, user: 'ann', period, transaction: order }));
  const paid = lost(transaction('transaction.completed', { id: order, user: 'ann', product: 'pro', subscription: sub, period, at: now + 1 }));
  now += 30 * MINUTE;
  await check();
  assert.deepEqual([await site.left('ann'), site.mail.length], [[], 0], 'the last hour is left to normal delivery');
  now += HOUR;
  await check();
  assert.deepEqual([await site.left('ann'), (await site.account('ann')).plan.status, site.outcome(paid)], [[['pro', 40]], 'active', 'applied']);
  assert.deepEqual([site.mail.length, site.mail[0].subject.includes('补上 2 条'), site.mail[0].text.includes(order), /@example/.test(site.mail[0].text)], [1, true, true, false]);
  // Found already, or delivered late after all: nothing is added twice and nobody is told again.
  await site.spend('ann');
  await check();
  await site.deliver(paid);
  assert.deepEqual([await site.left('ann'), site.mail.length], [[['pro', 39]], 1]);

  // More than one page, with a few gaps, some of them in need of a person. One that can't be read doesn't stop the rest.
  const packs = [];
  for (let i = 0; i < 450; i++) packs.push(lost(transaction('transaction.completed', { user: 'ben', at: now + i })));
  const missing = new Set([0, 199, 200, 449]);
  for (const [i, item] of packs.entries()) if (!missing.has(i)) await site.deliver(item);
  const wrong = lost(transaction('transaction.completed', { user: 'nobody' }));
  const broken = lost(transaction('transaction.completed', { user: 'ben' }));
  broken.data.details = null;
  const after = lost(transaction('transaction.completed', { user: 'ann' }));
  now += 2 * HOUR;
  assert.equal((await site.left('ben')).length, 446);
  await check();
  assert.deepEqual([(await site.left('ben')).length, await site.left('ann')], [450, [['pro', 39], ['pack', 30]]]);
  assert.deepEqual(site.issues(), [{ reason: 'event_failed', subject: broken.event_id }, { reason: 'unknown_user', subject: wrong.data.id }]);
  assert.equal(site.outcome(after), 'applied');
  const told = site.mail.length;
  await check();
  assert.equal(site.mail.length, told, 'known problems are not reported every day');
  broken.data.details = after.data.details;
  await check();
  assert.deepEqual(site.issues().map(item => item.reason), ['unknown_user'], 'solved once it can be read');

  // A missed refund ends the credits and stops the plan too.
  lost(adjustment('adjustment.updated', { order, sub, status: 'approved', total: 757 }));
  now += 2 * HOUR;
  await check();
  assert.deepEqual([await site.left('ann'), site.calls.filter(([, path]) => path === `/subscriptions/${sub}/cancel`).length], [[['pack', 30]], 1]);

  // When the check itself fails, a person is told once, and it catches up afterwards.
  const late = lost(transaction('transaction.completed', { user: 'ann' }));
  now += 2 * HOUR;
  const before = site.mail.length;
  site.provider.down = true;
  await check();
  now += DAY;
  await check();
  assert.deepEqual([site.mail.length - before, site.mail.at(-1).subject.includes('check_failed'), site.outcome(late)], [1, true, undefined]);
  site.provider.down = false;
  await check();
  assert.deepEqual([site.outcome(late), site.issues().map(item => item.reason)], ['applied', ['unknown_user']]);

  const unset = shop({ PADDLE_API_KEY: '' });
  await worker.scheduled({}, unset.env);
  assert.deepEqual([unset.calls.length, unset.mail.length], [0, 0], 'silent until payments are set up');
}

// Payment records go after three years. A plan that is still running, and everything newer, stays.
{
  const site = shop();
  const { sub } = await subscribe(site, 'ann');
  const ended = await subscribe(site, 'ben');
  await site.deliver(adjustment('adjustment.created', { order: ended.paid.data.id, sub: ended.sub, status: 'approved', total: 757 }));
  await site.deliver(subscription('subscription.canceled', { id: ended.sub, user: 'ben', status: 'canceled', started: ended.period[0] }));
  await site.deliver(transaction('transaction.completed', { user: 'nobody' }));
  site.db.exec('UPDATE billing_issues SET resolved_at = ' + now);
  const start = now;
  const kept = () => ['payments', 'adjustments', 'subscriptions', 'billing_events', 'billing_issues'].map(table => site.all(`SELECT count(*) AS n FROM ${table}`)[0].n);
  const before = kept();
  assert.ok(before.every(n => n > 0));
  now = addMonths(start, 36) - DAY;
  const recent = transaction('transaction.completed', { user: 'ann' });
  await site.deliver(recent);
  await worker.scheduled({}, site.env);
  assert.deepEqual(kept(), before.map((n, i) => n + (i === 0 || i === 3 ? 1 : 0)), 'nothing goes early');
  now = addMonths(start, 36) + DAY;
  await worker.scheduled({}, site.env);
  assert.deepEqual([kept(), site.all('SELECT id FROM payments')[0].id, site.all('SELECT id FROM subscriptions')[0].id], [[1, 0, 1, 1, 0], recent.data.id, sub]);
  assert.deepEqual(await site.left('ann'), [['pack', 30]]);
}

// [10] Long essays use two credits. A failed review uses none.
{
  const site = shop();
  await buyPack(site, 'ann');
  const used = async words => {
    const before = (await site.left('ann'))[0][1];
    assert.equal(await site.spend('ann', words), 'ok');
    return before - (await site.left('ann'))[0][1];
  };
  assert.deepEqual([await used(1), await used(1500), await used(1501), await used(3000)], [1, 1, 2, 2]);
  await reserve(site.env, 'ann', { id: 'fails', words: 3000, credits: 2 });
  assert.equal((await site.left('ann'))[0][1], 22);
  await settle(site.env, 'fails', 'unavailable');
  assert.equal((await site.left('ann'))[0][1], 24);
}

// Billing pages open for customers even when checkout is closed. An account that still pays cannot be deleted.
{
  const site = shop();
  assert.equal((await site.call('ann', 'GET', '/api/billing/portal')).status, 404);
  const { sub, period } = await subscribe(site, 'ann');
  site.env.CHECKOUT = 'off';
  const go = async to => { const { status, headers } = await site.call('ann', 'GET', '/api/billing/portal' + to); return [status, headers.get('location')?.split('action=')[1]]; };
  assert.deepEqual([await go(''), await go('?to=cancel'), await go('?to=card'), await go('?to=https://evil.test')], [[302, 'overview'], [302, 'cancel_subscription'], [302, 'card'], [302, 'overview']]);
  assert.deepEqual(site.calls.at(-1), ['POST', '/customers/ctm_1/portal-sessions', { subscription_ids: [sub] }]);
  assert.equal((await site.call(null, 'GET', '/api/billing/portal')).status, 401);
  site.provider.down = true;
  assert.equal((await site.call('ann', 'GET', '/api/billing/portal')).status, 503);
  const remove = () => site.call('ann', 'POST', '/api/account/delete', { email: 'ann@example.com' });
  assert.equal((await remove()).code, 'subscription_active');
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'ann', period, change: { action: 'cancel', effective_at: iso(period[1]) }, at: now + 1 }));
  assert.equal((await remove()).status, 200);
  await site.deliver(subscription('subscription.canceled', { id: sub, user: 'ann', status: 'canceled', at: now + 2 }));
  assert.deepEqual([site.all('SELECT count(*) AS n FROM grants')[0].n, site.all('SELECT user_id, total FROM payments'), site.issues()], [0, [{ user_id: 'ann', total: 757 }], []], 'the ledger stays');
  for (const [method, path, status] of [['GET', '/api/billing', 404], ['GET', '/api/billing/webhook', 405], ['POST', '/api/billing/order', 405], ['GET', '/api/billing/constructor', 404]]) assert.equal((await site.call('ben', method, path)).status, status, path);
}

// Live tester mode: a pack only. Existing Pro plans and full-price orders are still honored.
const DISCOUNT = make('dsc');
const LIVE = { PADDLE_API_KEY: 'pdl_live_apikey_1', PADDLE_CLIENT_TOKEN: 'live_abc123', PADDLE_INTERNAL_DISCOUNT_ID: DISCOUNT };
const PUBLIC = { ...LIVE, CHECKOUT: 'on', PADDLE_INTERNAL_DISCOUNT_ID: undefined };
{
  // Nothing is known about where live notifications come from until the list has loaded once.
  const site = shop(LIVE);
  const early = transaction('transaction.completed', { user: 'zoe' });
  site.provider.down = true;
  assert.equal(await site.deliver(early), 503, 'sent again later');
  site.provider.down = false;
  assert.deepEqual([await site.deliver(early), await site.left('zoe'), site.provider.lists], [200, [['pack', 30]], 2]);

  const tester = await site.account('ann');
  const customer = await site.account('zoe');
  assert.deepEqual([tester.checkout, tester.checkoutProducts, tester.customer], ['live_abc123', ['pack'], undefined]);
  assert.ok(!JSON.stringify(tester).includes(DISCOUNT));
  assert.deepEqual([customer.checkout, customer.checkoutProducts, customer.customer, (await site.buy('zoe', 'pack')).code], [undefined, undefined, undefined, 'closed']);
  const blocked = await site.buy('ann', 'pro');
  assert.deepEqual([blocked.status, blocked.code, site.calls], [403, 'closed', []]);

  const sub = make('sub');
  const period = month(now);
  await site.deliver(subscription('subscription.created', { id: sub, user: 'ann', period }));
  await site.deliver(transaction('transaction.completed', { user: 'ann', product: 'pro', subscription: sub, period, origin: 'subscription_recurring' }));
  assert.deepEqual([await site.left('ann'), (await site.account('ann')).customer], [[['pro', 40]], 'ctm_1']);
  assert.deepEqual(site.all('SELECT user_id, internal FROM payments ORDER BY user_id'), [{ user_id: 'ann', internal: 1 }, { user_id: 'zoe', internal: 0 }]);
  assert.match((await site.call('ann', 'GET', '/api/billing/portal?to=cancel')).headers.get('location'), /cancel_subscription/);
  assert.deepEqual(site.calls.at(-1), ['POST', '/customers/ctm_1/portal-sessions', { subscription_ids: [sub] }]);

  for (const settings of [{ CHECKOUT: 'off' }, { PADDLE_CLIENT_TOKEN: 'test_abc123' }, { PADDLE_API_KEY: 'pdl_sdbx_apikey_1' }, { PADDLE_API_KEY: 'x_pdl_live_1' },
    { PADDLE_WEBHOOK_SECRET: '' }, { PADDLE_INTERNAL_DISCOUNT_ID: undefined }, { PADDLE_INTERNAL_DISCOUNT_ID: 'dsc_bad' }]) {
    const closed = shop({ ...LIVE, ...settings });
    assert.deepEqual([(await closed.account('ann')).checkout, (await closed.buy('ann', 'pack')).code, closed.calls.length], [undefined, 'closed', 0], JSON.stringify(settings));
  }
  assert.equal(await shop({ ...LIVE, PADDLE_API_KEY: '' }).deliver(early), 503, 'without a key it is not set up');
}

// Public sales need both live switches and no tester list or discount.
{
  const site = shop({ ...PUBLIC, ACCOUNT_TESTERS: '' });
  const customer = await site.account('zoe');
  assert.deepEqual([customer.open, customer.checkout, customer.checkoutMode, customer.checkoutProducts],
    [true, 'live_abc123', 'public', ['pro', 'pack']]);
  assert.equal((await site.call('zoe', 'GET', '/api/account')).checkout, undefined, 'cached tester UI cannot advertise a $0 order');
  assert.equal((await site.call('ann', 'POST', '/api/billing/checkout', { product: 'pack' })).code, 'closed');
  assert.equal(site.calls.length, 0, 'stale tester UI cannot create a public order');
  assert.equal((await site.buy(null, 'pack')).status, 401);
  const { order } = await site.buy('zoe', 'pack');
  assert.equal((await site.call('zoe', 'POST', '/api/billing/checkout', { order })).code, 'closed');
  const resume = name => site.call(name, 'POST', '/api/billing/checkout', { order }, { 'X-Swash-Checkout': 'public' });
  assert.equal((await resume('ann')).status, 404);
  assert.equal((await resume('zoe')).order, order);
  assert.equal((await site.buy('zoe', 'pack')).order, order);
  assert.equal(site.calls.filter(([method]) => method === 'POST').length, 1);
  site.env.PADDLE_INTERNAL_DISCOUNT_ID = DISCOUNT;
  site.orders.get(order).discount_id = DISCOUNT;
  assert.equal((await resume('zoe')).code, 'invalid_order');
  delete site.orders.get(order).discount_id;
  site.env.CHECKOUT = 'off';
  assert.equal((await resume('zoe')).code, 'closed');
  const done = transaction('transaction.completed', { id: order, user: 'zoe' });
  await site.deliver(done);
  await site.deliver(done);
  assert.deepEqual([await site.left('zoe'), site.all('SELECT internal FROM payments'), (await site.account('zoe')).receipts],
    [[['pack', 30]], [{ internal: 0 }], true]);
  assert.equal((await site.call('zoe', 'GET', '/api/billing/portal')).status, 302);
  for (const change of [{ ACCOUNTS: 'testers' }, { CHECKOUT: 'yes' }, { PADDLE_CLIENT_TOKEN: 'test_abc' },
    { PADDLE_PRICE_PRO: PACK }, { PADDLE_API_KEY: '' }, { PADDLE_WEBHOOK_SECRET: '' }]) {
    const closed = shop({ ...PUBLIC, ...change });
    assert.deepEqual([(await closed.account('ann')).checkout, (await closed.buy('ann', 'pack')).code, closed.calls.length],
      [undefined, 'closed', 0], JSON.stringify(change));
  }
}

// All arrival orders must lead to the same full refund and cancellation, even with duplicate notifications.
for (const sequence of ['SPR', 'PSR', 'SRP', 'PRS', 'RSP', 'RPS']) {
  const site = shop(PUBLIC);
  const { order } = await site.buy('zoe', 'pro');
  const sub = make('sub');
  const period = month(now);
  const events = {
    S: subscription('subscription.created', { id: sub, user: 'zoe', period, transaction: order }),
    P: transaction('transaction.completed', { id: order, user: 'zoe', product: 'pro', subscription: sub, period }),
    R: adjustment('adjustment.updated', { order, sub, total: 757, status: 'approved', at: now + MINUTE })
  };
  for (const key of sequence) {
    assert.equal(await site.deliver(events[key]), 200);
    assert.equal(await site.deliver(events[key]), 200);
    if (key === 'P' && sequence.startsWith('P')) {
      assert.deepEqual([(await site.account('zoe')).plan.status, await site.left('zoe')], ['pending', [['pro', 40]]]);
      assert.equal((await site.buy('zoe', 'pro')).code, 'has_pro');
      assert.equal((await site.call('zoe', 'POST', '/api/account/delete', { email: 'zoe@example.com' })).code, 'subscription_active');
    }
  }
  assert.deepEqual([await site.left('zoe'), site.issues(), site.calls.filter(([, path]) => path.endsWith('/cancel'))],
    [[], [], [['POST', `/subscriptions/${sub}/cancel`, { effective_from: 'immediately' }]]], sequence);
  await site.deliver(subscription('subscription.canceled', { id: sub, user: 'zoe', status: 'canceled', at: now + 2 * MINUTE }));
  assert.equal((await site.account('zoe')).plan, undefined);
}

// Concurrent retries and later subscription updates must not issue another cancellation
// while the provider's subscription.canceled notification is in flight.
{
  const site = shop(PUBLIC);
  const { order, sub, period } = await subscribe(site, 'zoe');
  const approval = adjustment('adjustment.updated', { order, sub, total: 757, status: 'approved', at: now + MINUTE });
  assert.deepEqual(await Promise.all([site.deliver(approval), site.deliver(approval)]), [200, 200]);
  await site.deliver(subscription('subscription.updated', { id: sub, user: 'zoe', period, at: now + 2 * MINUTE }));
  assert.deepEqual(site.calls.filter(([, path]) => path.endsWith('/cancel')),
    [['POST', `/subscriptions/${sub}/cancel`, { effective_from: 'immediately' }]]);
}

// A small approved adjustment plus a larger pending one suspends credits without canceling early.
{
  const site = shop(PUBLIC);
  const { order, sub } = await subscribe(site, 'zoe');
  const pending = make('adj');
  await site.deliver(adjustment('adjustment.created', { id: pending, order, sub, total: 699, tax: 0, kind: 'partial' }));
  await site.deliver(adjustment('adjustment.created', { order, sub, total: 58, status: 'approved', kind: 'partial', parts: 'tax' }));
  assert.deepEqual([await site.left('zoe'), site.calls.some(([, path]) => path.endsWith('/cancel'))], [[], false]);
  await site.deliver(adjustment('adjustment.updated', { id: pending, order, sub, total: 699, tax: 0, kind: 'partial', status: 'approved', at: now + MINUTE }));
  assert.equal(site.calls.at(-1)[1], `/subscriptions/${sub}/cancel`);
}

// The provider retries for up to 30 days. Sync grace ends after seven, without rolling forward on retries.
{
  const site = shop(PUBLIC);
  const { sub, period } = await subscribe(site, 'zoe');
  const next = month(period[1]);
  const due = at => subscription('subscription.updated', { id: sub, user: 'zoe', status: 'past_due', period: next, started: period[0], at });
  now = next[0] + 8 * DAY;
  await site.deliver(due(now));
  await site.deliver(due(next[0] + MINUTE));
  assert.deepEqual([await site.left('zoe'), (await site.account('zoe')).pro], [[], next[0] + 7 * DAY]);
  now = next[0] + 30 * DAY;
  await site.deliver(subscription('subscription.canceled', { id: sub, user: 'zoe', status: 'canceled', started: period[0] }));
  assert.deepEqual([(await site.account('zoe')).plan, (await site.account('zoe')).pro], [undefined, next[0] + 7 * DAY]);
}

// Only a safe reason reaches the browser. Failed reads must leave the original order open.
{
  const site = shop(LIVE);
  const failed = async code => {
    const { headers, ...response } = await site.buy('ann', 'pack');
    assert.deepEqual(response, { status: 503, code });
  };
  const payments = () => site.all('SELECT id, status FROM payments');
  site.provider.transactionReply = [{ code: 'forbidden', detail: 'fake private provider detail' }, 403];
  await failed('checkout_auth');
  assert.deepEqual(payments(), []);
  site.provider.transactionReply = [{ id: make('txn'), status: 'draft', origin: 'api', collection_mode: 'automatic',
    custom_data: { user_id: 'ann' }, currency_code: 'USD', items: items('pro') }, 201];
  await failed('checkout_mismatch');
  assert.deepEqual(payments(), []);
  delete site.provider.transactionReply;
  const { order } = await site.buy('ann', 'pack');
  site.provider.transactionReply = [{ code: 'unauthorized' }, 401];
  await failed('checkout_auth');
  assert.deepEqual(payments(), [{ id: order, status: 'open' }]);
  assert.deepEqual(site.calls.map(([method, path]) => [method, path]), [
    ['POST', '/transactions'], ['POST', '/transactions'], ['POST', '/transactions'], ['GET', '/transactions/' + order]
  ]);
}

// A payment link can resume this tester's own unfinished pack. It must never create a replacement.
{
  const site = shop(LIVE);
  const { order, email } = await site.buy('ann', 'pack');
  assert.deepEqual([email, site.calls[0]], ['ann@example.com',
    ['POST', '/transactions', { items: [{ price_id: PACK, quantity: 1 }], collection_mode: 'automatic', custom_data: { user_id: 'ann' } }]]);
  const resume = (name, id = order) => site.call(name, 'POST', '/api/billing/checkout', { product: 'pack', order: id });
  const mine = await resume('ann');
  assert.deepEqual([mine.status, mine.order, mine.email], [200, order, email]);
  for (const result of [await resume('ben'), await resume('ann', make('txn')), await resume('ann', ''), await resume('ann', null)]) {
    assert.ok(result.status >= 400 && !result.order);
  }
  const draft = site.orders.get(order);
  site.orders.set(order, { ...draft, discount_id: DISCOUNT });
  assert.equal((await site.call('ann', 'POST', '/api/billing/checkout', { order })).order, order);
  for (const change of [{ custom_data: { user_id: 'ben' } }, { items: items('pro') }, { items: [...items('pack'), ...items('pack')] },
    { items: [{ ...draft.items[0], quantity: 2 }] }, { currency_code: 'EUR' }, { discount_id: make('dsc') },
    { items: [{ price: price(PACK, 500), quantity: 1 }] }, { status: 'canceled' }]) {
    site.orders.set(order, { ...draft, ...change });
    assert.ok((await resume('ann')).status >= 400, JSON.stringify(change));
  }
  assert.equal(site.calls.filter(([method]) => method === 'POST').length, 1);
}

// A full discount covers the pre-tax subtotal, which can be less than the $9.90 inclusive price.
function freePack(id, subtotal = '990') {
  return transaction('transaction.completed', { id, user: 'ann', discount_id: DISCOUNT,
    details: { totals: { subtotal, discount: subtotal, tax: '0', total: '0', grand_total: '0', fee: '0' } } });
}
for (const subtotal of ['990', '832']) {
  const site = shop(LIVE);
  const { order } = await site.buy('ann', 'pack');
  const completed = freePack(order, subtotal);
  const state = async () => (await site.call('ann', 'GET', '/api/billing/order?id=' + order)).state;
  assert.deepEqual([await site.deliver(completed, { secret: 'other' }), await state(), await site.left('ann')], [401, 'waiting', []]);
  assert.deepEqual(await Promise.all([site.deliver(completed), site.deliver(completed)]), [200, 200]);
  assert.deepEqual([await state(), site.outcome(completed), site.all('SELECT internal, total FROM payments')], ['done', 'applied', [{ internal: 1, total: 0 }]]);
  const { credits } = await site.account('ann');
  assert.deepEqual(credits.map(c => [c.kind, c.total, c.left, c.until]), [['pack', 30, 30, addMonths(now - 1000, 12)]]);
  assert.equal(await site.spend('ann'), 'ok');
  assert.equal(await site.deliver(completed), 200);
  assert.equal(await site.deliver({ ...completed, event_id: make('evt') }), 200);
  assert.deepEqual([await site.left('ann'), site.issues(), site.all('SELECT revoked_at FROM grants')], [[['pack', 29]], [], [{ revoked_at: null }]]);
}

// A failed attempt can be retried on a real draft. A failed notification cannot manufacture one.
for (const kind of ['open', 'missing', 'other product', 'external', 'sandbox']) {
  const site = shop(kind === 'sandbox' ? { PADDLE_INTERNAL_DISCOUNT_ID: DISCOUNT } : LIVE);
  const order = kind === 'missing' ? make('txn') : (await site.buy('ann', 'pack')).order;
  if (kind === 'other product') site.db.prepare("UPDATE payments SET product = 'pro' WHERE id = ?").run(order);
  if (kind === 'external') site.db.prepare('UPDATE payments SET internal = 0 WHERE id = ?').run(order);
  const failed = transaction('transaction.payment_failed', { id: order, user: 'ann', status: 'ready' });
  assert.equal(await site.deliver(failed), 200);
  const paid = freePack(order);
  assert.equal(await site.deliver(paid), 200);
  assert.deepEqual(await site.left('ann'), kind === 'open' ? [['pack', 30]] : [], kind);
}

// A signature alone cannot turn an unrecognized discount or a stray transaction into a free pack.
for (const [reason, change] of [
  ['no order', data => { data.id = make('txn'); }],
  ['other account', data => { data.custom_data.user_id = 'ben'; }],
  ['removed from testers', (_, env) => { env.ACCOUNT_TESTERS = 'ben@example.com'; }],
  ['other discount', data => { data.discount_id = make('dsc'); }],
  ['no discount ID', data => { data.discount_id = null; }],
  ['wrong price', data => { data.items[0].price.unit_price.amount = '999'; }],
  ['no user claim', data => { data.custom_data = null; }],
  ['no total', data => { data.details.totals.total = null; }],
  ['balance outstanding', data => { data.details.totals.grand_total = '1'; }],
  ['nonzero tax', data => { data.details.totals.tax = '1'; }],
  ['zero subtotal', data => { Object.assign(data.details.totals, { subtotal: '0', discount: '0' }); }],
  ['discount missing from settings', (_, env) => { delete env.PADDLE_INTERNAL_DISCOUNT_ID; }],
  ['other origin', data => { data.origin = 'web'; }],
  ['not completed', data => { data.status = 'ready'; }],
  ['other currency', data => { data.currency_code = 'EUR'; }],
  ['two packs', data => { data.items[0].quantity = 2; }],
  ['extra item', data => { data.items.push(...items('pro')); }],
  ['subscription', data => { data.subscription_id = make('sub'); }],
  ['partial discount', data => { Object.assign(data.details.totals, { discount: '989', total: '1', grand_total: '1' }); }],
  ['no discount', data => { data.details.totals.discount = '0'; }]
]) {
  const site = shop(LIVE);
  const completed = freePack((await site.buy('ann', 'pack')).order);
  change(completed.data, site.env);
  // Recording the first failure must not make a retry look like an order the server created.
  assert.deepEqual([await site.deliver(completed), await site.deliver(completed)], [200, 200], reason);
  assert.deepEqual([site.outcome(completed), site.all('SELECT id FROM grants')], ['review', []], reason);
}

{
  const site = shop(LIVE);
  const { order } = await buyPack(site, 'ann');
  assert.deepEqual(await site.left('ann'), [['pack', 30]]);
  await site.deliver(adjustment('adjustment.created', { order, total: 1048, status: 'approved' }));
  assert.deepEqual(await site.left('ann'), [], 'a full refund still revokes a paid live pack');
}

// Notifications are taken only from the provider's own addresses. A good signature from anywhere else is not enough.
{
  const site = shop(LIVE);
  now += 2 * HOUR; // the list from before is old by now
  const item = transaction('transaction.completed', { user: 'ann' });
  assert.equal(await site.deliver(item), 200);
  assert.equal(site.provider.lists, 1);
  for (const ip of ['198.51.100.1', '203.0.113.8', '', '2001:db8::1', '203.0.113.7, 198.51.100.1']) assert.equal(await site.deliver(item, { ip }), 403, ip);
  assert.equal(site.provider.lists, 1, 'strangers cannot make it fetch over and over');
  // A new address works once the list says so, without waiting an hour. Whole ranges work too.
  site.provider.ranges = [HOME + '/32', '198.51.100.0/30'];
  now += 2 * MINUTE;
  assert.deepEqual([await site.deliver(item, { ip: '198.51.100.3' }), await site.deliver(item, { ip: '198.51.100.4' }), site.provider.lists], [200, 403, 2]);
  // The list can't be fetched, or makes no sense: the last good one still counts.
  now += 2 * HOUR;
  site.provider.down = true;
  assert.deepEqual([await site.deliver(item), await site.deliver(item, { ip: '192.0.2.1' })], [200, 403]);
  site.provider.down = false;
  for (const ranges of [[], ['everyone'], undefined]) {
    site.provider.ranges = ranges;
    now += 2 * HOUR;
    assert.deepEqual([await site.deliver(item), await site.deliver(item, { ip: '192.0.2.1' })], [200, 403]);
  }
}

// Drive the real account offers against the in-memory Worker. Paddle.js is the only checkout stub.
{
  const textOf = node => typeof node === 'string' ? node : node.textContent + node.children.map(textOf).join('');
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = {
    createElement() {
      return {
        textContent: '', dataset: {}, children: [], isConnected: true,
        append(...items) { this.children.push(...items); },
        setAttribute() {}, remove() {}, addEventListener(name, fn) { this[name] = fn; }
      };
    },
    head: { append: node => queueMicrotask(node.onload) }
  };
  for (const mode of ['sandbox', 'testers', 'public']) {
    const live = mode !== 'sandbox';
    const tester = mode === 'testers';
    const site = shop(tester ? LIVE : live ? PUBLIC : {});
    const provider = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (!url.startsWith('/api/billing/')) return provider(url, init);
      const { status, ...data } = await site.call('ann', init.method ?? 'GET', url, init.body && JSON.parse(init.body), init.headers);
      return Response.json(data, { status });
    };
    const opened = [];
    const seen = [];
    let emit;
    let events = ['checkout.closed'];
    globalThis.window = { Paddle: {
      Environment: { set: name => seen.push(name) },
      Initialize({ token, pwCustomer, eventCallback }) {
        seen.push({ token, pwCustomer });
        emit = name => eventCallback({ name });
      },
      Update: options => seen.push(options),
      Checkout: {
        open(options) {
          opened.push(options);
          if (!events) throw new Error('cannot open');
          events.forEach(emit);
        },
        close() {} // No second event after checkout.completed.
      }
    } };
    const { createBilling } = await import('./public/billing.js?mode=' + mode);
    const account = await site.account('ann');
    const billing = createBilling(redraw);
    const tools = { say() {}, close() {}, redraw };
    let rows;
    const copy = () => rows.map(textOf).join(' ');
    const buttons = () => rows.flatMap(row => row.children).filter(node => node.dataset?.product);
    const buy = () => buttons().find(node => node.dataset.product === 'pack').click();
    function redraw() {
      billing.identify(account);
      rows = billing.section(account, tools);
    }
    redraw();
    assert.deepEqual(buttons().map(node => node.dataset.product), tester ? ['pack'] : ['pro', 'pack']);
    assert.equal(copy().includes('This is a test checkout.'), !live);
    assert.equal(copy().includes('$0'), tester);
    assert.ok(copy().includes('1,500 words') && copy().includes('$9.90'));
    assert.deepEqual(seen, []);
    if (live) {
      site.provider.transactionReply = [{ code: 'forbidden' }, 403];
      await buy();
      assert.match(copy(), /authorization failed/i);
      assert.deepEqual([seen, opened], [[], []]);
      delete site.provider.transactionReply;
    }
    await buy();
    assert.match(copy(), /closed checkout/);
    assert.deepEqual(seen, [...(live ? [] : ['sandbox']), { token: account.checkout, pwCustomer: {} }]);
    const [{ transactionId: order, settings, customer }] = opened;
    assert.deepEqual([settings.displayMode, settings.showAddDiscounts, customer.email, site.orders.has(order)], ['overlay', tester, account.email, true]);
    if (!live) continue;
    for (const [sequence, expected] of [
      [null, /couldn’t open/], [['checkout.error'], /couldn’t open/], [['checkout.payment.error'], /couldn’t open/],
      [['checkout.payment.failed', 'checkout.closed'], /Payment failed/]
    ]) {
      events = sequence;
      await buy();
      assert.match(copy(), expected);
    }
    events = ['checkout.completed'];
    await buy();
    assert.match(copy(), /Waiting for confirmation/);
    assert.deepEqual([buttons(), await site.left('ann')], [[], []], 'the browser cannot grant credits');
    assert.equal(await site.deliver(tester ? freePack(order) : transaction('transaction.completed', { id: order, user: 'ann' })), 200);
    for (let i = 0; i < 40 && !copy().includes('All set'); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.match(copy(), /All set/);
    billing.identify(await site.account('ann'));
    await Promise.resolve();
    assert.deepEqual(seen.at(-1), { pwCustomer: { id: 'ctm_1' } });
    billing.identify({ email: null });
    await Promise.resolve();
    assert.deepEqual(seen.at(-1), { pwCustomer: {} });
  }
  for (const name of ['window', 'document', 'matchMedia']) delete globalThis[name];
}

console.log('Billing: ok');
