// The payment provider's API and signatures. Sandbox only: live credentials count as missing.
import { isTester } from './http.js';

const API = 'https://sandbox-api.paddle.com';
const SANDBOX = true;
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

export const hasKey = env => /_sdbx/.test(env.PADDLE_API_KEY ?? '');

// Everything a purchase needs, or null.
function settings(env) {
  const { PADDLE_CLIENT_TOKEN: token, PADDLE_PRICE_PRO: pro, PADDLE_PRICE_PACK: pack } = env;
  return hasKey(env) && env.PADDLE_WEBHOOK_SECRET && /^test_\w+$/.test(token ?? '')
    && [pro, pack].every(id => /^pri_[a-z\d]{26}$/.test(id ?? '')) && pro !== pack
    ? { token, prices: { pro, pack } } : null;
}

// CHECKOUT: "testers" opens it for the addresses in ACCOUNT_TESTERS, anything else is off.
export const checkoutFor = (env, email) => env.CHECKOUT === 'testers' && isTester(env, email) ? settings(env) : null;

// Tests and our own purchases stay out of revenue and customer numbers.
export const isInternal = (env, email) => SANDBOX || isTester(env, email);

// Returns { data } or { code }, never throws. "failed" also covers no answer in time.
export async function paddle(env, method, path, body) {
  if (!hasKey(env)) return { code: 'failed' };
  try {
    const response = await fetch(API + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), body: body && JSON.stringify(body),
      headers: { authorization: 'Bearer ' + env.PADDLE_API_KEY, 'content-type': 'application/json', 'paddle-version': '1' }
    });
    const { data, error } = await response.json();
    return response.ok && data ? { data } : { code: error?.code ?? 'failed' };
  } catch {
    return { code: 'failed' };
  }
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
