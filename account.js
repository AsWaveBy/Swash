import { balance, proUntil } from './credits.js';
import { isTester, json, network, readJson } from './http.js';
import { currentPlan, customerOf, hasPaid } from './ledger.js';
import { checkoutFor } from './paddle.js';

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COOKIE = '__Host-swash-session';
const SESSION_LIFE = 90 * DAY;
const CODE_LIFE = 10 * MINUTE;
const CODE_TRIES = 5;
const EMAIL_SENDS = 5; // per hour
// Per UTC day.
const EMAIL_TRIES = 50;
const NETWORK_SENDS = 20;
const NETWORK_TRIES = 60;
const SITE_SENDS = 500;

// ACCOUNTS: "on" for everyone, "testers" for the addresses in ACCOUNT_TESTERS, anything else is off.
function mode(env) {
  const ready = env.DB && env.EMAIL && typeof env.ACCOUNT_SECRET === 'string' && env.ACCOUNT_SECRET.length >= 32;
  return ready && ['on', 'testers'].includes(env.ACCOUNTS) ? env.ACCOUNTS : 'off';
}

function allowed(env, email) {
  return mode(env) === 'on' || isTester(env, email);
}

function address(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(email)
    ? email : null;
}

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const bytes = text => new TextEncoder().encode(text);

async function keyed(env, ...parts) {
  const key = await crypto.subtle.importKey('raw', bytes(env.ACCOUNT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, bytes(parts.join('\n'))));
}

const sessionHash = async token => hex(await crypto.subtle.digest('SHA-256', bytes(token)));

function randomCode() {
  // Discard the top of the range so every code is equally likely.
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0] >= 4294000000);
  return String(value[0] % 1000000).padStart(6, '0');
}

function setCookie(token, age) {
  return { 'set-cookie': `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}` };
}

// Counts one attempt and says whether it is still within today's limit.
async function within(env, now, limit, ...parts) {
  const key = await keyed(env, 'attempt', Math.floor(now / DAY), ...parts);
  const { count } = await env.DB.prepare(`INSERT INTO attempts (key, count, expires_at) VALUES (?1, 1, ?2)
    ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`)
    .bind(key, (Math.floor(now / DAY) + 1) * DAY).first();
  return count <= limit;
}

function message(email, code, language) {
  const zh = language === 'zh';
  const lines = zh
    ? ['你的 Swash 登录验证码是：', code, '10 分钟内有效。请不要把它告诉任何人，我们不会向你索要验证码。', '如果不是你本人操作，忽略这封邮件即可。']
    : ['Your Swash sign-in code is:', code, 'It works for 10 minutes. Don’t share it. We will never ask you for it.', 'If you didn’t request this, you can ignore this email.'];
  const signature = 'Swash · ASWAVEBY LLC · hello@aswaveby.com';
  return {
    to: email,
    from: { email: 'login@swash.aswaveby.com', name: 'Swash' },
    replyTo: 'hello@aswaveby.com',
    subject: zh ? `${code} 是你的 Swash 登录验证码` : `${code} is your Swash sign-in code`,
    text: [...lines, '', signature].join('\n\n'),
    html: `<div lang="${zh ? 'zh-CN' : 'en'}" style="max-width:480px;margin:0 auto;padding:24px;font:16px/1.6 system-ui,sans-serif;color:#05206c">`
      + `<p>${lines[0]}</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>`
      + `<p>${lines[2]}</p><p>${lines[3]}</p><p style="color:#5d6b79;font-size:14px;margin-top:32px">${signature}</p></div>`
  };
}

async function sendCode(request, env, data) {
  const email = address(data.email);
  if (!email) return json({ code: 'invalid_email' }, 400);
  if (!allowed(env, email)) return json({ code: 'closed' }, 403);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM codes WHERE expires_at <= ?1 AND since <= ?2').bind(now, now - HOUR)
  ]);
  if (!await within(env, now, NETWORK_SENDS, 'send', network(request.headers.get('cf-connecting-ip')))) {
    return json({ code: 'ip_limit' }, 429);
  }
  const code = randomCode();
  // One statement decides and records, so parallel requests cannot send twice.
  const slot = await env.DB.prepare(`INSERT INTO codes (email, hash, expires_at, tries, sent_at, sends, since)
    VALUES (?1, ?2, ?3, 0, ?4, 1, ?4)
    ON CONFLICT (email) DO UPDATE SET hash = ?2, expires_at = ?3, tries = 0, sent_at = ?4,
      sends = CASE WHEN since <= ?5 THEN 1 ELSE sends + 1 END, since = CASE WHEN since <= ?5 THEN ?4 ELSE since END
    WHERE sent_at <= ?6 AND (since <= ?5 OR sends < ?7) RETURNING sends`)
    .bind(email, await keyed(env, 'code', email, code), now + CODE_LIFE, now, now - HOUR, now - MINUTE, EMAIL_SENDS).first();
  if (!slot) return json({ code: 'slow_down' }, 429);
  let failed = !await within(env, now, SITE_SENDS, 'mail');
  if (!failed) {
    try {
      await env.EMAIL.send(message(email, code, data.language));
    } catch {
      failed = true;
    }
  }
  if (!failed) return json({ sent: true });
  await env.DB.prepare('UPDATE codes SET expires_at = 0 WHERE email = ?1').bind(email).run();
  return json({ code: 'mail_failed' }, 503);
}

async function verify(request, env, data) {
  const email = address(data.email);
  const code = typeof data.code === 'string' ? data.code.replace(/\s/g, '') : '';
  if (!email || !/^\d{6}$/.test(code)) return json({ code: 'wrong_code' }, 400);
  if (!allowed(env, email)) return json({ code: 'closed' }, 403);
  const now = Date.now();
  if (!await within(env, now, NETWORK_TRIES, 'try', network(request.headers.get('cf-connecting-ip')))) {
    return json({ code: 'ip_limit' }, 429);
  }
  // Spend a try before comparing, then retire the code so it signs in only once.
  const row = await env.DB.prepare(`UPDATE codes SET tries = tries + 1
    WHERE email = ?1 AND expires_at > ?2 AND tries < ?3 RETURNING hash`).bind(email, now, CODE_TRIES).first();
  if (!row) return json({ code: 'code_expired' }, 400);
  // Counted only against a live code, so guesses at a dead one cannot lock an address out.
  if (!await within(env, now, EMAIL_TRIES, 'try-email', email)) return json({ code: 'email_limit' }, 429);
  const hash = await keyed(env, 'code', email, code);
  if (row.hash !== hash) return json({ code: 'wrong_code' }, 400);
  const used = await env.DB.prepare(`UPDATE codes SET expires_at = 0
    WHERE email = ?1 AND hash = ?2 AND expires_at > ?3 RETURNING email`).bind(email, hash, now).first();
  if (!used) return json({ code: 'code_expired' }, 400);

  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO NOTHING')
      .bind(crypto.randomUUID(), email, now),
    env.DB.prepare('INSERT INTO sessions (hash, user_id, created_at, expires_at) SELECT ?1, id, ?2, ?3 FROM users WHERE email = ?4')
      .bind(await sessionHash(token), now, now + SESSION_LIFE, email)
  ]);
  return json({ email }, 200, setCookie(token, SESSION_LIFE / 1000));
}

// The signed-in user, or null. Every later feature must go through here.
export async function currentUser(request, env) {
  if (mode(env) === 'off') return null;
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-swash-session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return null;
  const hash = await sessionHash(token);
  const user = await env.DB.prepare(`SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.hash = ?1 AND sessions.expires_at > ?2`).bind(hash, Date.now()).first();
  return user && allowed(env, user.email) ? { ...user, session: hash } : null;
}

export async function accountApi(request, env, url) {
  const action = url.pathname.slice('/api/account'.length);
  const actions = ['/code', '/verify', '/signout', '/delete'];
  if (action && !actions.includes(action)) return json({ code: 'invalid' }, 404);
  if (request.method !== (action ? 'POST' : 'GET')) return json({ code: 'invalid' }, 405);
  if (url.search || (action && request.headers.get('origin') !== url.origin)) return json({ code: 'invalid' }, 403);

  if (!action) {
    const user = await currentUser(request, env);
    if (!user) return json({ open: mode(env) === 'on', email: null });
    const [credits, pro, plan, receipts] = await Promise.all([balance(env, user.id), proUntil(env, user.id), currentPlan(env, user.id), hasPaid(env, user.id)]);
    const shop = checkoutFor(env, user.email, request);
    const customer = shop && await customerOf(env, user.id, plan);
    return json({ open: mode(env) === 'on', email: user.email, credits, pro,
      ...(plan && { plan: { status: plan.status, renewsAt: plan.renewsAt, cancelAt: plan.cancelAt } }),
      ...(receipts && { receipts }), ...(shop && { checkout: shop.token, checkoutMode: shop.mode, checkoutProducts: Object.keys(shop.prices) }),
      ...(customer && { customer }) });
  }
  if (mode(env) === 'off') return json({ code: 'closed' }, 503);
  const { data, code } = await readJson(request, 1000);
  if (code) return json({ code }, 400);
  if (action === '/code') return sendCode(request, env, data);
  if (action === '/verify') return verify(request, env, data);

  const user = await currentUser(request, env);
  if (!user) return json({ code: 'signed_out' }, 401, setCookie('', 0));
  if (action === '/signout') {
    const statement = data.everywhere === true
      ? env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(user.id)
      : env.DB.prepare('DELETE FROM sessions WHERE hash = ?1').bind(user.session);
    await statement.run();
    return json({ email: null }, 200, setCookie('', 0));
  }
  // Typing the address again guards against a stray click.
  if (address(data.email) !== user.email) return json({ code: 'email_mismatch' }, 400);
  // Deleting the account would not stop the charges.
  const plan = await currentPlan(env, user.id);
  if (plan && !plan.cancelAt) return json({ code: 'subscription_active' }, 409);
  await env.PAID?.getByName(user.id).fetch('https://paid.internal/', { method: 'DELETE', body: '{}' });
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM codes WHERE email = ?1').bind(user.email),
    env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(user.id)
  ]);
  return json({ email: null }, 200, setCookie('', 0));
}
