import { button, element } from './ui.js';
import { t } from './i18n.js';

const RESEND = 60;

async function send(action, body) {
  try {
    const response = await fetch('/api/account/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json();
    return response.ok ? data : { code: data.code ?? 'failed' };
  } catch {
    return { code: 'failed' };
  }
}

function explain(code) {
  return {
    invalid_email: t('这个邮箱地址不完整，请检查一下。', 'Check the email address. Something is missing.'),
    closed: t('登录还在内部测试，这个邮箱暂时不能用。', 'Sign-in is still in private testing. This address can’t use it yet.'),
    slow_down: t('发送得太频繁了。请先看看收件箱和垃圾邮件，过一会儿再试。', 'Too many codes for this address. Check your inbox and spam folder, then try again later.'),
    ip_limit: t('这个网络今天尝试的次数太多，请明天再试。', 'Too many attempts from this network today. Try again tomorrow.'),
    email_limit: t('这个邮箱今天输错的次数太多，请明天再试。', 'Too many wrong codes for this address today. Try again tomorrow.'),
    mail_failed: t('验证码没有发出去，请过几分钟再试。', 'The code couldn’t be sent. Try again in a few minutes.'),
    wrong_code: t('验证码不对，请再看一下邮件。', 'That code isn’t right. Check the email again.'),
    code_expired: t('这个验证码已失效，请重新发送。', 'That code no longer works. Send a new one.'),
    email_mismatch: t('和当前登录的邮箱不一致。', 'That doesn’t match the address you’re signed in with.'),
    signed_out: t('登录已过期，请重新登录。', 'You’ve been signed out. Sign in again.')
  }[code] ?? t('没有连上，请检查网络后再试。', 'Couldn’t connect. Check your network and try again.');
}

export function openAccount(account, onChange) {
  if (document.getElementById('account')) return;
  const opener = document.activeElement;
  const dialog = element('dialog');
  dialog.id = 'account';
  const heading = element('div', '', 'heading');
  const title = element('h2');
  title.id = 'accountTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  heading.append(title, button(t('关闭', 'Close'), () => dialog.close()));
  const body = element('div');
  const status = element('p');
  status.setAttribute('role', 'status');
  dialog.append(heading, body, status);
  let timer;
  let busy = false;

  function show(name, ...nodes) {
    clearInterval(timer);
    title.textContent = name;
    status.textContent = '';
    body.replaceChildren(...nodes);
  }

  // One request at a time. Returns null when it failed and says why.
  async function request(action, data) {
    if (busy) return null;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    status.textContent = t('请稍候…', 'One moment…');
    const result = await send(action, data);
    busy = false;
    dialog.removeAttribute('aria-busy');
    status.textContent = result.code ? explain(result.code) : '';
    if (result.code === 'signed_out') {
      onChange(null);
      askEmail();
      status.textContent = explain(result.code);
    }
    return result.code ? null : result;
  }

  function field(text, type, options) {
    const label = element('label', text);
    const input = Object.assign(element('input'), { type, required: true, ...options });
    label.append(input);
    return { label, input };
  }

  function form(submit, ...nodes) {
    const node = element('form');
    node.noValidate = true;
    node.append(...nodes);
    node.addEventListener('submit', event => {
      event.preventDefault();
      submit();
    });
    return node;
  }

  function submitButton(text, style = 'primary') {
    const node = element('button', text, style);
    node.type = 'submit';
    return node;
  }

  function askEmail(value = '') {
    const { label, input } = field(t('邮箱', 'Email'), 'email', { autocomplete: 'email', maxLength: 254, value });
    show(t('登录 Swash', 'Sign in to Swash'),
      element('p', t('不用密码。我们会发一个 6 位验证码到你的邮箱，第一次登录会自动创建账号。',
        'No password. We’ll email you a 6-digit code. Your first sign-in creates the account.')),
      form(async () => {
        const email = input.value.trim();
        if (await request('code', { email, language: t('zh', 'en') })) askCode(email);
      }, label, submitButton(t('发送验证码', 'Send code'))),
      element('p', t('账号只保存你的邮箱和批改次数。作文仍然只在这个浏览器里。',
        'Your account holds your email address and review credits. Your essays stay in this browser.'), 'note'));
    input.focus();
  }

  function askCode(email) {
    const { label, input } = field(t('6 位验证码', '6-digit code'), 'text',
      { autocomplete: 'one-time-code', inputMode: 'numeric', maxLength: 7 });
    const resend = button('', async () => {
      if (await request('code', { email, language: t('zh', 'en') })) {
        input.value = '';
        input.focus();
        wait();
        status.textContent = t('新的验证码已发送，之前的已失效。', 'New code sent. The earlier one no longer works.');
      }
    });
    function wait() {
      const until = Date.now() + RESEND * 1000;
      clearInterval(timer);
      const tick = () => {
        const left = Math.ceil((until - Date.now()) / 1000);
        resend.disabled = left > 0;
        resend.textContent = left > 0 ? t(`重新发送（${left} 秒）`, `Send again (${left}s)`) : t('重新发送', 'Send again');
        if (left <= 0) clearInterval(timer);
      };
      timer = setInterval(tick, 1000);
      tick();
    }
    const others = element('div', '', 'account-actions');
    others.append(resend, button(t('换个邮箱', 'Use another email'), () => { if (!busy) askEmail(email); }));
    const submit = async () => {
      const result = await request('verify', { email, code: input.value });
      if (result) {
        showAccount(await onChange(result.email));
      } else if (input.isConnected) input.select();
    };
    input.addEventListener('input', () => { if (/^\s*\d{3}\s?\d{3}\s*$/.test(input.value)) submit(); });
    show(t('查看邮箱', 'Check your email'),
      element('p', t(`验证码已发送到 ${email}，10 分钟内有效。没收到请看看垃圾邮件。`,
        `We sent a code to ${email}. It works for 10 minutes. If you can’t find it, check your spam folder.`)),
      form(submit, label, submitButton(t('登录', 'Sign in'))), others);
    wait();
    input.focus();
  }

  function creditLine({ kind, left, total, until }) {
    const date = new Date(until).toLocaleDateString(t('zh-CN', 'en-US'), { year: 'numeric', month: 'long', day: 'numeric' });
    const name = kind === 'pro' ? 'Swash Pro' : t('批改包', 'Review Pack');
    return element('p', t(`${name}：还剩 ${left}/${total} 次，${date}到期`, `${name}: ${left} of ${total} reviews left until ${date}`));
  }

  function showAccount({ email, credits = [] }) {
    const signOut = async everywhere => {
      if (await request('signout', { everywhere })) {
        onChange(null);
        dialog.close();
      }
    };
    const actions = element('div', '', 'account-actions');
    const here = button(t('退出登录', 'Sign out'), () => signOut(false), 'secondary');
    actions.append(here, button(t('退出所有设备', 'Sign out everywhere'), () => signOut(true)));
    show(t('账号', 'Account'), element('p', t('已登录：', 'Signed in as ') + email, 'account-email'),
      ...credits.map(creditLine),
      element('p', t('作文只在这个浏览器里，退出登录不会影响它们。', 'Your essays stay in this browser. Signing out doesn’t affect them.')),
      actions, button(t('删除账号', 'Delete account'), () => confirmDelete({ email, credits }), 'danger'));
    here.focus();
  }

  function confirmDelete({ email, credits }) {
    const lost = credits.reduce((sum, grant) => sum + grant.left, 0);
    if (busy) return;
    const { label, input } = field(t('输入你的邮箱来确认', 'Type your email address to confirm'), 'email',
      { autocomplete: 'off', maxLength: 254 });
    const actions = element('div', '', 'account-actions');
    actions.append(submitButton(t('永久删除', 'Delete permanently'), 'danger'),
      button(t('取消', 'Cancel'), () => { if (!busy) showAccount({ email, credits }); }));
    show(t('删除账号', 'Delete account'),
      element('p', t('账号会立即删除，无法恢复。这个浏览器里的作文不会被删除。',
        'Your account is deleted right away and can’t be recovered. Essays in this browser are not deleted.')),
      ...(lost ? [element('p', t(`剩余的 ${lost} 次批改会一起作废。`, `You’ll also lose your ${lost} remaining review${lost === 1 ? '' : 's'}.`), 'error')] : []),
      form(async () => {
        if (await request('delete', { email: input.value })) {
          onChange(null);
          dialog.close();
        }
      }, label, actions));
    input.focus();
  }

  dialog.addEventListener('close', () => {
    clearInterval(timer);
    dialog.remove();
    if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  if (account.email) showAccount(account);
  else askEmail();
}
