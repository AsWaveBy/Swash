// Turns payment notifications into the ledger and into review credits. Every write can be repeated safely:
// a notification may arrive twice, late or out of order.
import { PRODUCTS, internalDiscount, isInternal, matchesItem, productOf } from './paddle.js';

const time = value => value ? Date.parse(value) : null;
const cents = value => value === null || value === undefined ? null : Number(value);

// Event times carry microseconds. Two events in one millisecond must still sort.
export function version(value) {
  const digits = (value.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0');
  return Date.parse(value) * 1000 + Number(digits.slice(3, 6));
}

// The same day of a later month, or its last day.
export function addMonths(start, months) {
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + months);
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.getTime();
}

// The buyer is the account that opened the checkout, never whoever owns the email typed there.
// An order or subscription already on record must agree with the notification.
async function buyer(env, data, payment, subscription) {
  const claimed = typeof data.custom_data?.user_id === 'string' ? data.custom_data.user_id : null;
  const { results } = await env.DB.prepare(`SELECT user_id FROM payments WHERE id = ?1 AND user_id IS NOT NULL
    UNION SELECT user_id FROM subscriptions WHERE id = ?2 AND user_id IS NOT NULL`).bind(payment, subscription).run();
  const known = results.map(row => row.user_id);
  const id = claimed ?? known[0] ?? null;
  if (known.some(item => item !== id)) return { issue: 'user_mismatch' };
  const user = id && await env.DB.prepare('SELECT id, email FROM users WHERE id = ?1').bind(id).first();
  return user ? { id, email: user.email } : { id: known.length ? id : null, issue: 'unknown_user' };
}

// Tax may be on top or included. Only the live internal pack can be discounted.
async function mistake(env, data, product, user) {
  if (data.items.length !== 1 || !product) return 'unknown_price';
  if (!matchesItem(data, product) || data.status !== 'completed') return 'wrong_amount';
  const totals = data.details.totals;
  const { subtotal, total, tax, discount } = totals;
  const { amount } = PRODUCTS[product];
  if (![subtotal, total, tax, discount].every(value => typeof value === 'string' && /^\d+$/.test(value))) return 'wrong_amount';
  if (Number(total) > 0) {
    return discount === '0' && Number(subtotal) + Number(tax) === Number(total)
      && [subtotal, total].includes(String(amount)) ? null : 'wrong_amount';
  }

  // A 100% discount covers the pre-tax subtotal, which is lower where the price includes VAT.
  const allowed = internalDiscount(env);
  if (product !== 'pack' || !allowed || data.discount_id !== allowed || data.subscription_id
    || data.origin !== 'api' || data.collection_mode !== 'automatic' || !isInternal(env, user.email)
    || data.custom_data?.user_id !== user.id || tax !== '0' || totals.grand_total !== '0'
    || discount !== subtotal || Number(subtotal) <= 0 || Number(subtotal) > amount) return 'wrong_amount';
  // A notification under review also creates a payment row. It must never authorize its own replay.
  const own = await env.DB.prepare(`SELECT 1 FROM payments WHERE id = ?1 AND user_id = ?2 AND product = 'pack'
    AND internal = 1 AND (status = 'open' OR EXISTS (SELECT 1 FROM grants WHERE payment_id = ?1 AND user_id = ?2))`)
    .bind(data.id, user.id).first();
  return own ? null : 'wrong_amount';
}

const netRefund = `coalesce(SUM(CASE WHEN action IN ('refund', 'chargeback', 'chargeback_warning') THEN total
  WHEN action IN ('chargeback_reverse', 'chargeback_warning_reverse') THEN -total ELSE 0 END), 0)`;

// A pending full refund suspends credits. Only approved adjustments can stop renewals.
const settleRefunds = (env, payment, now) => env.DB.prepare(`UPDATE grants SET revoked_at = CASE WHEN (
    SELECT ${netRefund}
    FROM adjustments WHERE payment_id = ?1 AND status IN ('pending_approval', 'approved')
  ) >= (SELECT total FROM payments WHERE id = ?1 AND total > 0) THEN coalesce(revoked_at, min(?2, expires_at)) END
  WHERE payment_id = ?1`).bind(payment, now);

// Any of the payment, subscription or approved refund may arrive last.
// Recheck the stored amounts, including reversals, and only stop the latest paid period.
function refundedPlan(env, payment, subscription) {
  if (!payment && !subscription) return null;
  return env.DB.prepare(`SELECT s.id FROM grants g
    JOIN subscriptions s ON s.id = g.subscription_id AND s.user_id = g.user_id
    JOIN payments p ON p.id = g.payment_id
    WHERE ${payment ? 'g.payment_id' : 'g.subscription_id'} = ?1
      AND g.revoked_at IS NOT NULL AND s.status <> 'canceled' AND p.total > 0
      AND NOT EXISTS (SELECT 1 FROM grants WHERE subscription_id = s.id AND starts_at > g.starts_at)
      AND (SELECT ${netRefund} FROM adjustments WHERE payment_id = p.id AND status = 'approved') >= p.total`)
    .bind(payment || subscription);
}

// Unused monthly credits never carry over, even when a new period starts early.
const endEarlier = (env, subscription, start) => env.DB.prepare(`UPDATE grants SET expires_at = ?2
  WHERE subscription_id = ?1 AND starts_at < ?2 AND expires_at > ?2`).bind(subscription, start);

async function payment(env, event, at) {
  const data = event.data;
  const { id, origin, customer_id: customer, subscription_id: subscription, details: { totals } } = data;
  // Changing a card creates an empty transaction. Nothing was bought.
  if (origin === 'subscription_payment_method_change') return { statements: [] };
  const now = Date.now();
  const occurred = time(event.occurred_at);
  const done = event.event_type === 'transaction.completed';
  const product = productOf(env, data.items[0]?.price?.id);
  const user = await buyer(env, data, id, subscription);
  const status = done ? 'completed' : data.status === 'past_due' ? 'past_due' : 'failed';
  // A failed attempt must preserve the product and internal flag of the original draft.
  const statements = [env.DB.prepare(`INSERT INTO payments (id, user_id, product, status, subscription_id, customer_id, currency,
      subtotal, tax, total, fee, internal, created_at, failed_at, completed_at, version)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
    ON CONFLICT (id) DO UPDATE SET user_id = coalesce(payments.user_id, excluded.user_id),
      product = CASE WHEN payments.status = 'open' AND excluded.status = 'failed' THEN payments.product ELSE excluded.product END,
      internal = CASE WHEN payments.status = 'open' AND excluded.status = 'failed' THEN payments.internal ELSE excluded.internal END,
      status = CASE WHEN excluded.status = 'failed' THEN payments.status ELSE excluded.status END,
      subscription_id = excluded.subscription_id, customer_id = excluded.customer_id, currency = excluded.currency,
      subtotal = excluded.subtotal, tax = excluded.tax, total = excluded.total, fee = excluded.fee,
      failed_at = coalesce(excluded.failed_at, payments.failed_at), completed_at = excluded.completed_at, version = excluded.version
    WHERE payments.status <> 'completed' AND (excluded.status = 'completed' OR excluded.version > payments.version)`)
    .bind(id, user.id ?? null, product, status, subscription, customer, data.currency_code, cents(totals.subtotal), cents(totals.tax),
      cents(totals.total), cents(totals.fee), Number(isInternal(env, user.email)), occurred, done ? null : occurred, done ? occurred : null, at)];
  const current = { table: 'payments', id };
  // A failed attempt grants nothing and needs nobody: the page or the provider tells the customer.
  if (!done) return { statements, current };

  let issue = user.issue ?? await mistake(env, data, product, user);
  if (!issue && product === 'pro') {
    const older = subscription && await env.DB.prepare(`SELECT 1 FROM subscriptions WHERE user_id = ?1 AND id <> ?2 AND status <> 'canceled'
      AND started_at < coalesce((SELECT started_at FROM subscriptions WHERE id = ?2), ?3)`).bind(user.id, subscription, occurred).first();
    if (!subscription) issue = 'no_subscription';
    else if (older) issue = 'duplicate_subscription';
  }
  if (issue) return { statements, current, issues: [{ reason: issue, subject: id, user: user.id }] };

  const { credits, months } = PRODUCTS[product];
  const start = time(product === 'pro' && data.billing_period?.starts_at || data.billed_at || event.occurred_at);
  const end = product === 'pro' ? time(data.billing_period?.ends_at) ?? addMonths(start, 1) : addMonths(start, months);
  // Once per payment, and once per subscription and billing period.
  statements.push(env.DB.prepare(`INSERT INTO grants (id, user_id, kind, source, credits, starts_at, expires_at, payment_id, subscription_id)
    SELECT ?1, id, ?3, ?4, ?5, ?6, min(?7, coalesce((SELECT MIN(starts_at) FROM grants WHERE subscription_id = ?9 AND starts_at > ?6), ?7)), ?8, ?9
    FROM users WHERE id = ?2 ON CONFLICT DO NOTHING`)
    .bind(crypto.randomUUID(), user.id, product, 'paddle:' + (product === 'pro' ? `${subscription}:${start}` : id), credits, start, end, id,
      product === 'pro' ? subscription : null));
  if (product === 'pro') statements.push(endEarlier(env, subscription, start));
  statements.push(settleRefunds(env, id, now));
  return { statements, current, granted: { id, user: user.id }, checkRefund: product === 'pro' && id };
}

async function subscription(env, event, at) {
  const data = event.data;
  const { id, customer_id: customer, status, scheduled_change: change } = data;
  if (data.items.length !== 1 || productOf(env, data.items[0].price?.id) !== 'pro') {
    return { statements: [], issues: [{ reason: 'unknown_price', subject: id }] };
  }
  const user = await buyer(env, data, data.transaction_id ?? null, id);
  const known = user.issue === 'unknown_user' && user.id; // Its account was deleted.
  // The same unpaid period can be reported several times. Retries must not restart grace.
  const unpaid = status === 'past_due' ? time(data.current_billing_period?.starts_at) : null;
  const statement = env.DB.prepare(`INSERT INTO subscriptions (id, user_id, customer_id, status, started_at, renews_at, cancel_at,
      past_due_at, canceled_at, version)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    ON CONFLICT (id) DO UPDATE SET user_id = coalesce(subscriptions.user_id, excluded.user_id), customer_id = excluded.customer_id,
      status = excluded.status, renews_at = excluded.renews_at, cancel_at = excluded.cancel_at,
      past_due_at = CASE WHEN excluded.status = 'past_due' THEN coalesce(subscriptions.past_due_at, excluded.past_due_at)
        WHEN excluded.status = 'canceled' THEN subscriptions.past_due_at END,
      canceled_at = excluded.canceled_at, version = excluded.version
    WHERE subscriptions.status <> 'canceled' AND (excluded.status = 'canceled' OR excluded.version > subscriptions.version)`)
    .bind(id, user.issue && !known ? null : user.id, customer, status, time(data.started_at ?? data.created_at), time(data.next_billed_at),
      change?.action === 'cancel' ? time(change.effective_at) : null,
      status === 'past_due' ? unpaid ?? time(event.occurred_at) : null, time(data.canceled_at), at);
  // A new period that isn't paid for still ends the one before it.
  return { statements: [statement, ...(unpaid ? [endEarlier(env, id, unpaid)] : [])], current: { table: 'subscriptions', id },
    issues: user.issue && !known ? [{ reason: user.issue, subject: id }] : [] };
}

async function adjustment(env, event, at) {
  const data = event.data;
  const { id, transaction_id: payment, subscription_id: subscription, action, status, totals } = data;
  const dispute = ['chargeback', 'chargeback_warning'].includes(action);
  const paid = await env.DB.prepare('SELECT user_id FROM payments WHERE id = ?1').bind(payment).first();
  const statements = [
    env.DB.prepare(`INSERT INTO adjustments (id, payment_id, subscription_id, customer_id, action, status, currency, tax, total, fee,
        retained_fee, chargeback_fee, created_at, version)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
      ON CONFLICT (id) DO UPDATE SET status = excluded.status, tax = excluded.tax, total = excluded.total, fee = excluded.fee,
        retained_fee = excluded.retained_fee, chargeback_fee = excluded.chargeback_fee, version = excluded.version
      WHERE excluded.version > adjustments.version`)
      .bind(id, payment, subscription, data.customer_id, action, status, data.currency_code, cents(totals.tax), cents(totals.total), cents(totals.fee),
        cents(totals.retained_fee), cents(data.payout_totals?.chargeback_fee?.amount), time(data.created_at), at),
    settleRefunds(env, payment, Date.now()),
    ...(dispute ? [env.DB.prepare(`UPDATE users SET disputed_at = coalesce(disputed_at, ?2)
      WHERE id = (SELECT user_id FROM payments WHERE id = ?1)`).bind(payment, time(event.occurred_at))] : [])
  ];
  const issue = !paid ? 'unknown_payment' : dispute ? 'chargeback' : action === 'refund' && status === 'rejected' ? 'refund_rejected' : null;
  return { statements, current: { table: 'adjustments', id },
    issues: issue ? [{ reason: issue, subject: payment, user: paid?.user_id }] : [],
    // A tax-only refund, for example after adding a VAT number, takes nothing away.
    partial: paid && action === 'refund' && status !== 'rejected' && !(data.items ?? []).every(item => item.type === 'tax'),
    checkRefund: status === 'approved' && payment };
}

const handlers = {
  'transaction.completed': payment,
  'transaction.payment_failed': payment,
  'subscription.created': subscription,
  'subscription.updated': subscription,
  'subscription.canceled': subscription,
  'adjustment.created': adjustment,
  'adjustment.updated': adjustment
};
export const EVENTS = Object.keys(handlers);

const report = (env, { reason, subject, user = null }, event, now) => env.DB.prepare(`INSERT INTO billing_issues (reason, subject, event_id, user_id, created_at)
  VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (reason, subject) DO UPDATE SET resolved_at = NULL, event_id = excluded.event_id
  WHERE resolved_at IS NOT NULL RETURNING reason, subject`).bind(reason, subject, event, user, now);

export async function openIssue(env, issue, event = null) {
  return (await report(env, issue, event, Date.now()).run()).results;
}

// Returns { issues, cancel }: new issues to tell a person about, and a refunded subscription to stop.
export async function applyEvent(env, event) {
  const handler = handlers[event.event_type];
  if (!handler) return { issues: [], cancel: null };
  // One left for review may be delivered again once its cause is fixed.
  const seen = await env.DB.prepare('SELECT outcome FROM billing_events WHERE id = ?1').bind(event.event_id).first();
  if (seen && seen.outcome !== 'review') return { issues: [], cancel: null };
  const at = version(event.occurred_at);
  const now = Date.now();
  const { statements, current, issues = [], granted, partial, checkRefund } = await handler(env, event, at);
  const subject = event.data.id;
  // Check both sides of the change in the same D1 transaction. Only the event
  // that completes the refund can request cancellation, even on concurrent delivery.
  const refund = refundedPlan(env, checkRefund, current?.table === 'subscriptions' && current.id);
  if (refund) {
    statements.unshift(refund);
    statements.push(refund);
  }
  const record = env.DB.prepare(`INSERT INTO billing_events (id, type, subject, occurred_at, received_at, outcome)
    VALUES (?1, ?2, ?3, ?4, ?5, ${issues.length ? "'review'" : current
    ? `CASE WHEN (SELECT version FROM ${current.table} WHERE id = ?3) = ?6 THEN 'applied' ELSE 'stale' END` : "'ignored'"})
    ON CONFLICT (id) DO UPDATE SET outcome = excluded.outcome, received_at = excluded.received_at`);
  const results = await env.DB.batch([
    ...statements,
    ...(issues.length ? [] : [env.DB.prepare(`UPDATE billing_issues SET resolved_at = ?2
      WHERE resolved_at IS NULL AND (event_id = ?1 OR (reason = 'unknown_payment' AND subject = ?3))`).bind(event.event_id, now, subject)]),
    ...issues.map(issue => report(env, issue, event.event_id, now)),
    issues.length || !current ? record.bind(event.event_id, event.event_type, subject, time(event.occurred_at), now)
      : record.bind(event.event_id, event.event_type, subject, time(event.occurred_at), now, at)
  ]);
  const opened = issues.length ? results.slice(statements.length, statements.length + issues.length).flatMap(item => item.results) : [];

  if (granted && !await env.DB.prepare('SELECT 1 FROM grants WHERE payment_id = ?1').bind(granted.id).first()) {
    // Paid twice for the same billing period.
    opened.push(...await openIssue(env, { reason: 'duplicate_period', subject: granted.id, user: granted.user }, event.event_id));
  }
  if (partial && await env.DB.prepare('SELECT 1 FROM grants WHERE payment_id = ?1 AND revoked_at IS NULL').bind(event.data.transaction_id).first()) {
    opened.push(...await openIssue(env, { reason: 'partial_refund', subject: event.data.transaction_id }, event.event_id));
  }
  const cancel = refund && !results[0].results.length ? results[statements.length - 1].results[0]?.id : null;
  return { issues: opened, cancel: cancel ?? null };
}

// A completed Pro payment already represents a subscription. Block a second purchase and
// account deletion even if the subscription details are still on their way.
export async function currentPlan(env, user) {
  const row = await env.DB.prepare(`SELECT * FROM (
      SELECT id, customer_id, status, renews_at, cancel_at, started_at FROM subscriptions
        WHERE user_id = ?1 AND status <> 'canceled'
      UNION ALL
      SELECT p.subscription_id, p.customer_id, 'pending', NULL, NULL, p.created_at
        FROM payments p JOIN grants g ON g.payment_id = p.id AND g.user_id = p.user_id
        WHERE p.user_id = ?1 AND p.product = 'pro' AND p.status = 'completed' AND p.subscription_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE id = p.subscription_id)
    ) ORDER BY cancel_at IS NOT NULL, started_at LIMIT 1`).bind(user).first();
  return row && { id: row.id, customer: row.customer_id, status: row.status, renewsAt: row.renews_at, cancelAt: row.cancel_at };
}

// Who the account is to the provider: its plan's customer, or the one on its latest payment.
export const customerOf = async (env, user, plan) => plan?.customer ?? (await env.DB.prepare(`SELECT customer_id FROM payments
  WHERE user_id = ?1 AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`).bind(user).first())?.customer_id;

// Payment records are kept for three years, as the privacy policy says. A subscription stays as long as it exists.
export function dropOld(env) {
  const limit = addMonths(Date.now(), -36);
  return env.DB.batch([
    'DELETE FROM payments WHERE coalesce(completed_at, created_at) < ?1',
    'DELETE FROM adjustments WHERE created_at < ?1',
    "DELETE FROM subscriptions WHERE status = 'canceled' AND coalesce(canceled_at, started_at) < ?1",
    'DELETE FROM billing_events WHERE received_at < ?1',
    'DELETE FROM billing_issues WHERE resolved_at < ?1'
  ].map(sql => env.DB.prepare(sql).bind(limit)));
}

export const hasPaid = async (env, user) => Boolean(await env.DB.prepare(`SELECT 1 FROM payments
  WHERE user_id = ?1 AND status = 'completed' AND customer_id IS NOT NULL`).bind(user).first());
