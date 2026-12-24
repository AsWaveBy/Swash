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
    subscription_active: t('订阅还在续费。请先取消订阅，再删除账号。', 'Your subscription still renews. Cancel it first, then delete your account.'),
    signed_out: t('登录已过期，请重新登录。', 'You’ve been signed out. Sign in again.')
  }[code] ?? t('没有连上，请检查网络后再试。', 'Couldn’t connect. Check your network and try again.');
}

const KEEP = 30 * 86400000; // The cloud copy after Pro ends.
const day = time => new Date(time).toLocaleDateString(t('zh-CN', 'en-US'), { year: 'numeric', month: 'long', day: 'numeric' });

// wanted: the product a buyer came for, highlighted once they are signed in.
export function openAccount(account, onChange, getSync = () => null, getBilling = () => null, wanted = '') {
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
    const note = element('p', t('账号会保存你的邮箱、批改次数和使用记录。作文默认只在这个浏览器里。',
      'Your account keeps your email address, review credits and usage records. Your essays stay in this browser by default. '), 'note');
    const policy = element('a', t('隐私政策', 'Privacy Policy'));
    policy.href = t('https://aswaveby.com/zh/privacy/#account', 'https://aswaveby.com/privacy/#account');
    policy.target = '_blank';
    policy.rel = 'noopener';
    note.append(policy);
    show(t('登录 Swash', 'Sign in to Swash'),
      ...(account.open ? [] : [element('p', t('登录目前只对受邀测试者开放。不登录也能免费批改。',
        'Sign-in is currently open to invited testers only. Free reviews work without it.'), 'account-email')]),
      element('p', t('不用密码。我们会发一个 6 位验证码到你的邮箱，第一次登录会自动创建账号。',
        'No password. We’ll email you a 6-digit code. Your first sign-in creates the account.')),
      form(async () => {
        const email = input.value.trim();
        if (await request('code', { email, language: t('zh', 'en') })) askCode(email);
      }, label, submitButton(t('发送验证码', 'Send code'))),
      note);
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

  function creditLine({ kind, left, total, until }, renews) {
    const date = day(until);
    if (kind === 'pro' && renews) return element('p', t(`Swash Pro：本期还剩 ${left}/${total} 次，${date}重置`, `Swash Pro: ${left} of ${total} reviews left, resets on ${date}`));
    const name = kind === 'pro' ? 'Swash Pro' : t('批改包', 'Review Pack');
    return element('p', t(`${name}：还剩 ${left}/${total} 次，${date}到期`, `${name}: ${left} of ${total} reviews left until ${date}`));
  }

  function problem(code) {
    return {
      offline: t('没有连上，请检查网络后再试。', 'Couldn’t connect. Check your network and try again.'),
      pro_ended: t('Pro 已结束，不能再上传新内容。', 'Pro has ended, so nothing new can be uploaded.'),
      signed_out: t('登录已过期，请重新登录。', 'You’ve been signed out. Sign in again.'),
      gone: t('这篇已经不在云端了。', 'This essay is no longer in the cloud.')
    }[code] ?? t('没有完成，请稍后再试。', 'That didn’t work. Try again later.');
  }

  function syncState({ code, at, large }) {
    const time = at ? new Date(at).toLocaleTimeString(t('zh-CN', 'en-US'), { hour: '2-digit', minute: '2-digit' }) : '';
    const text = {
      done: t(`已同步，${time} 完成。`, `Up to date as of ${time}.`),
      syncing: t('正在同步…', 'Syncing…'),
      full: t('云端空间已满。新内容只保存在这个浏览器里，删除一些旧作文后会继续同步。', 'Your cloud space is full. New work is saved in this browser only, until you delete some older essays.'),
      update: t('有一篇来自更新的版本。请刷新页面后再同步。', 'One essay comes from a newer version. Reload the page to sync it.'),
      blocked: t('其他标签页改过作文。请刷新页面后再同步。', 'Another tab changed your essays. Reload the page to sync.'),
      ended: t('云端的内容已取回，不再上传新内容。', 'Everything in the cloud is here. Nothing new is uploaded.'),
      waiting: t('等待同步…', 'Waiting to sync…')
    }[code] ?? problem(code);
    return text + (large ? t(` 有 ${large} 篇太长，只保存在这个浏览器里。`, ` ${large} too long to sync, saved in this browser only.`) : '');
  }

  // Shown only to accounts with Pro, or within 30 days of it ending.
  function syncSection(account) {
    const sync = getSync();
    if (!sync || !account.pro) return [];
    const ended = account.pro <= Date.now();
    const act = async (task, done) => {
      if (busy) return;
      busy = true;
      status.textContent = t('请稍候…', 'One moment…');
      const code = await task();
      busy = false;
      if (!dialog.isConnected) return;
      if (code) status.textContent = problem(code);
      else done();
    };
    const again = () => showAccount(account);
    const heading = element('h3', t('跨设备同步', 'Sync across devices'));
    const actions = element('div', '', 'account-actions');
    const nodes = [heading];
    if (ended) nodes.push(element('p', t(`Pro 已于${day(account.pro)}结束。云端副本保留到${day(account.pro + KEEP)}，之后删除。这个浏览器里的作文不受影响。`,
      `Pro ended on ${day(account.pro)}. Your cloud copy stays until ${day(account.pro + KEEP)} and is then deleted. Essays in this browser are not affected.`)));
    if (!sync.on()) {
      if (ended) return nodes;
      const { essays, cards } = sync.counts();
      nodes.push(element('p', t(`开启后，作文、批改和错题会存到你的账号，在其他已登录的设备上也能看到。这个浏览器会上传 ${essays} 篇作文和 ${cards} 条错题。`,
        `Your essays, feedback and practice cards will be stored in your account and appear on your other signed-in devices. This browser will upload ${essays} essay${essays === 1 ? '' : 's'} and ${cards} practice card${cards === 1 ? '' : 's'}.`)));
      actions.append(button(t('开启同步', 'Turn on sync'), () => act(() => sync.start(), again), 'primary'));
      return [...nodes, actions];
    }
    nodes.push(element('p', syncState(sync.status()), 'sync-state'));
    actions.append(
      button(t('立即同步', 'Sync now'), () => act(() => sync.run(), again), 'secondary'),
      button(t('最近删除', 'Recently deleted'), () => act(async () => {
        const items = await sync.deleted();
        if (!items) return 'offline';
        showDeleted(account, items);
      }, () => {})),
      button(t('在这个浏览器关闭', 'Turn off here'), () => {
        if (busy) return;
        sync.off();
        again();
      }),
      button(t('删除云端副本', 'Delete cloud copy'), () => {
        if (busy || !window.confirm(t('立即删除云端的全部作文、批改和错题，包括「最近删除」？所有设备都会停止同步，各浏览器里的作文会保留。',
          'Delete all essays, feedback and practice cards from the cloud now, including recently deleted ones? Every device stops syncing and keeps what is in its browser.'))) return;
        act(() => sync.erase(), again);
      }, 'danger'));
    return [...nodes, actions];
  }

  function showDeleted(account, items) {
    const list = element('ul', '', 'deleted');
    for (const { id, title: name, text, until } of items) {
      const row = element('li');
      const label = element('span', name || text?.trim().split('\n', 1)[0].slice(0, 48) || t('未命名', 'Untitled'));
      label.append(element('small', t(`保留到${day(until)}`, `Kept until ${day(until)}`)));
      const restore = button(t('恢复', 'Recover'), async () => {
        if (busy) return;
        busy = restore.disabled = true;
        const code = await getSync().recover(id);
        busy = restore.disabled = false;
        if (code) status.textContent = problem(code);
        else {
          row.remove();
          status.textContent = t('已恢复到「我的作文」。', 'Recovered to My essays.');
        }
      }, 'secondary');
      row.append(label, restore);
      list.append(row);
    }
    const back = button(t('返回', 'Back'), () => { if (!busy) showAccount(account); });
    show(t('最近删除', 'Recently deleted'),
      items.length ? list : element('p', t('没有最近删除的作文。', 'Nothing was deleted recently.')), back);
    back.focus();
  }

  function showAccount(account) {
    const { email, credits = [] } = account;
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
      ...credits.map(item => creditLine(item, account.plan?.renewsAt)),
      ...(getBilling()?.section(account, { wanted, say: text => { status.textContent = text; }, close: () => dialog.close(),
        redraw: async () => showAccount(await onChange(email)) }) ?? []),
      ...syncSection(account),
      element('p', getSync()?.on() ? t('退出登录会停止同步，这个浏览器里的作文会留下。', 'Signing out stops syncing. Essays in this browser stay here.')
        : t('作文只在这个浏览器里，退出登录不会影响它们。', 'Your essays stay in this browser. Signing out doesn’t affect them.')),
      actions, exportLink(), button(t('删除账号', 'Delete account'), () => confirmDelete(account), 'danger'));
    // The window can be longer than the screen. Keep its top in view.
    (body.querySelector(`[data-product="${wanted}"]`) ?? here).focus({ preventScroll: true });
    dialog.scrollTop = 0;
  }

  function exportLink() {
    const link = element('a', t('导出账号数据', 'Export account data'), 'account-export');
    link.href = '/api/account/export';
    link.download = '';
    return link;
  }

  function confirmDelete(account) {
    const { credits = [] } = account;
    const lost = credits.reduce((sum, grant) => sum + grant.left, 0);
    if (busy) return;
    const { label, input } = field(t('输入你的邮箱来确认', 'Type your email address to confirm'), 'email',
      { autocomplete: 'off', maxLength: 254 });
    const actions = element('div', '', 'account-actions');
    actions.append(submitButton(t('永久删除', 'Delete permanently'), 'danger'),
      button(t('取消', 'Cancel'), () => { if (!busy) showAccount(account); }));
    show(t('删除账号', 'Delete account'),
      element('p', t('账号和云端数据会立即删除，无法恢复。这个浏览器里的作文不会被删除。',
        'Your account and everything stored in it are deleted right away and can’t be recovered. Essays in this browser are not deleted.')),
      ...(lost ? [element('p', t(`剩余的 ${lost} 次批改会一起作废。`, `You’ll also lose your ${lost} remaining review${lost === 1 ? '' : 's'}.`), 'error')] : []),
      form(async () => {
        if (await request('delete', { email: input.value })) {
          getSync()?.off();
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
