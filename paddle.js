// The payment provider's API and signatures. The API key decides between sandbox and live. The client token
// has to be from the same side: a mix counts as not set up.
import { isTester } from './http.js';

const LIVE = { key: /^pdl_live_/, token: /^live_\w+$/, api: 'https://api.paddle.com' };
const SANDBOX = { key: /^pdl_sdbx_/, token: /^test_\w+$/, api: 'https://sandbox-api.paddle.com' };
const sideOf = env => [LIVE, SANDBOX].find(({ key }) => key.test(env.PADDLE_API_KEY ?? ''));
const TIMEOUT = 10000;
const TOLERANCE = 60; // seconds
export const CURRENCY = 'USD';
// The prices on the website, in cents. A payment that doesn't match grants nothing.
export const PRODUCTS = {
  pro: { amount: 699, credits: 40 },
  pack: { amount: 990, credits: 30, months: 12 }
};

export function productOf(env, price) {
  return price && [['pro', env.PADDLE_PRICE_PRO], ['pack', env.PADDLE_PRICE_PACK]].find(([, id]) => id === price)?.[0] || null;
}

export const hasKey = env => Boolean(sideOf(env));

export const internalDiscount = env => sideOf(env) === LIVE && /^dsc_[a-z\d]{26}$/.test(env.PADDLE_INTERNAL_DISCOUNT_ID ?? '')
  ? env.PADDLE_INTERNAL_DISCOUNT_ID : null;

// The draft we open and the payment we honor must have the same single item and unit price.
export function matchesItem(data, product) {
  const item = data.items?.[0];
  const unit = item?.price?.unit_price;
  return data.items?.length === 1 && item?.quantity === 1 && data.currency_code === CURRENCY
    && unit?.currency_code === CURRENCY && unit.amount === String(PRODUCTS[product].amount);
}

// Public checkout is opt-in on the live service only. Keep the two tester paths separate.
export function checkoutFor(env, email, request) {
  const { PADDLE_CLIENT_TOKEN: token, PADDLE_PRICE_PRO: pro, PADDLE_PRICE_PACK: pack } = env;
  const side = sideOf(env);
  if (!email || !side?.token.test(token ?? '') || !env.PADDLE_WEBHOOK_SECRET
    || ![pro, pack].every(id => /^pri_[a-z\d]{26}$/.test(id ?? '')) || pro === pack) return null;
  if (env.CHECKOUT === 'on' && env.ACCOUNTS === 'on' && side === LIVE) {
    // A cached tester page may still describe the order as a $0 test when the switches change.
    if (request.headers.get('X-Swash-Checkout') !== 'public') return null;
    return { mode: 'public', token, prices: { pro, pack } };
  }
  if (env.CHECKOUT !== 'testers' || !isTester(env, email)) return null;
  if (side === LIVE && !internalDiscount(env)) return null;
  return { mode: 'testers', token, prices: side === LIVE ? { pack } : { pro, pack } };
}

// Tests and our own purchases stay out of revenue and customer numbers.
export const isInternal = (env, email) => sideOf(env) !== LIVE || isTester(env, email);

// Keep the HTTP status even when an upstream error isn't JSON. Never forward the raw response.
export async function paddle(env, method, path, body) {
  const side = sideOf(env);
  if (!side) return { code: 'failed' };
  try {
    const response = await fetch(side.api + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), body: body && JSON.stringify(body),
      headers: { authorization: 'Bearer ' + env.PADDLE_API_KEY, 'content-type': 'application/json', 'paddle-version': '1' }
    });
    const { data, error } = await response.json().catch(() => null) ?? {};
    return response.ok && data ? { data, status: response.status } : { code: error?.code ?? 'failed', status: response.status };
  } catch {
    return { code: 'failed' };
  }
}

// The addresses notifications come from. They can change, so the list is fetched and never written down here.
const LIST_LIFE = 3600000;
const LIST_RETRY = 60000;
const lists = new Map();

async function loadAddresses(api) {
  try {
    // Public, so it works even when the key has expired.
    const response = await fetch(api + '/ips', { redirect: 'manual', signal: AbortSignal.timeout(3000) });
    const ranges = response.ok && (await response.json()).data?.ipv4_cidrs;
    return Array.isArray(ranges) && ranges.length && ranges.every(range => /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(range)) ? ranges : null;
  } catch {
    return null;
  }
}

const number = ip => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
function within(ip, range) {
  const [first, bits] = range.split('/');
  const size = 2 ** (32 - Number(bits));
  return Math.floor(number(ip) / size) === Math.floor(number(first) / size);
}

// Whether a notification comes from the provider's network. null: the list has never loaded, so it can't be told.
// An address that isn't listed makes it look again, at most once a minute. If that fails, the last list still counts.
export async function fromProvider(env, ip, now = Date.now()) {
  const { api } = sideOf(env);
  let list = lists.get(api);
  const listed = () => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip ?? '') && list.ranges.some(range => within(ip, range));
  if (list && now - list.loaded < LIST_LIFE && listed()) return true;
  if (!list || now - list.tried >= LIST_RETRY) {
    const ranges = await loadAddresses(api);
    if (ranges) list = { ranges, loaded: now, tried: now };
    else if (list) list = { ...list, tried: now };
    if (list) lists.set(api, list);
  }
  return list ? listed() : null;
}

const bytes = text => new TextEncoder().encode(text);

// Checks the Paddle-Signature header against the body exactly as it arrived.
export async function signed(header, body, secret, now = Date.now()) {
  const parts = (header ?? '').split(';').map(part => part.split('='));
  const time = parts.find(([name]) => name === 'ts')?.[1] ?? '';
  if (!/^\d{1,12}$/.test(time) || Math.abs(now / 1000 - Number(time)) > TOLERANCE) return false;
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const prefix = bytes(time + ':');
  const payload = new Uint8Array(prefix.length + body.length);
  payload.set(prefix);
  payload.set(body, prefix.length);
  // While a secret is being replaced there can be more than one h1.
  for (const [name, value] of parts) {
    if (name !== 'h1' || !/^[\da-f]{64}$/.test(value ?? '')) continue;
    if (await crypto.subtle.verify('HMAC', key, Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16)), payload)) return true;
  }
  return false;
}
