import { button, element } from './ui.js';
import { t } from './i18n.js';

const RESEND = 60;
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgIcon(...paths) {
  if (!document.createElementNS) return element('span');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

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
    closed: t('这个邮箱暂时无法登录。你仍可使用免费批改。', 'Sign-in is unavailable for this address. You can still use free reviews.'),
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

// wanted: a product to highlight after sign-in, or 'order' for an existing payment link.
export function openAccount(account, onChange, getSync = () => null, getBilling = () => null, wanted = '') {
  if (document.getElementById('account')) return;
  const opener = document.activeElement;
  const dialog = element('dialog');
  dialog.id = 'account';

  const heading = element('div', '', 'heading account-header');
  const title = element('h2');
  title.id = 'accountTitle';
  title.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', title.id);
  const closeBtn = button('', () => dialog.close(), 'account-close');
  closeBtn.append(svgIcon('M18 6L6 18', 'M6 6l12 12'), element('span', t('关闭', 'Close')));
  heading.append(title, closeBtn);

  const status = element('p', '', 'account-status');
  status.setAttribute('role', 'status');
  const body = element('div', '', 'account-body');
  dialog.append(heading, status, body);

  let timer;
  let busy = false;

  function setStatus(text, tone = '') {
    status.textContent = text;
    status.dataset.tone = text ? tone : '';
  }

  function show(view, name, ...nodes) {
    clearInterval(timer);
    dialog.dataset.view = view;
    title.textContent = name;
    setStatus('');
    body.replaceChildren(...nodes);
  }

  // One request at a time. Returns null when it failed and says why.
  async function request(action, data) {
    if (busy) return null;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    setStatus(t('请稍候…', 'One moment…'), 'busy');
    const result = await send(action, data);
    busy = false;
    dialog.removeAttribute('aria-busy');
    setStatus(result.code ? explain(result.code) : '', result.code ? 'error' : '');
    if (result.code === 'signed_out') {
      onChange(null);
      askEmail();
      setStatus(explain(result.code), 'error');
    }
    return result.code ? null : result;
  }

  function field(text, type, options) {
    const label = element('label');
    const caption = element('span', text, 'field-label');
    const input = Object.assign(element('input'), { type, required: true, ...options });
    label.append(caption, input);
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
    const { label, input } = field(t('邮箱地址', 'Email address'), 'email', {
      autocomplete: 'email', maxLength: 254, value, placeholder: 'name@example.com'
    });
    const intro = element('div', '', 'auth-intro');
    if (!account.open) {
      const gate = element('div', '', 'account-callout is-info');
      gate.append(
        svgIcon('M12 8v4', 'M12 16h.01', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'),
        element('p', t('登录目前只对受邀测试者开放。不登录也能免费批改。',
          'Sign-in is currently open to invited testers only. Free reviews work without it.'))
      );
      intro.append(gate);
    }
    intro.append(element('p', t('不用密码，输入邮箱接收 6 位验证码即可登录（首次登录自动创建账号）。登录后可订阅 Pro 或购买批改包，解锁 3,000 词长文批改与多设备同步。',
      'No password — we’ll email you a 6-digit code, and your first sign-in creates the account. Sign in to get Pro or a Review Pack for 3,000-word reviews and device sync.'), 'auth-lead'));

    const note = element('p', t('账号会保存你的邮箱、批改次数和使用记录。作文默认只在这个浏览器里。',
      'Your account keeps your email address, review credits and usage records. Your essays stay in this browser by default. '), 'account-footnote');
    const policy = element('a', t('隐私政策', 'Privacy Policy'));
    policy.href = t('https://aswaveby.com/zh/privacy/#account', 'https://aswaveby.com/privacy/#account');
    policy.target = '_blank';
    policy.rel = 'noopener';
    note.append(' ', policy);

    const labelForEntry = {
      pro: t('登录后查看 Swash Pro', 'Sign in to view Swash Pro'),
      pack: t('登录后查看批改包', 'Sign in to view the Review Pack'),
      order: t('登录后继续结账', 'Sign in to continue checkout')
    }[wanted];
    show('auth', labelForEntry ?? t('登录 Swash', 'Sign in to Swash'),
      intro,
      form(async () => {
        const email = input.value.trim();
        if (await request('code', { email, language: t('zh', 'en') })) askCode(email);
      }, label, submitButton(t('发送验证码', 'Send code'), 'primary auth-submit')),
      note);
    input.focus();
  }

  function askCode(email) {
    const { label, input } = field(t('6 位验证码', '6-digit code'), 'text', {
      autocomplete: 'one-time-code', inputMode: 'numeric', maxLength: 7, placeholder: '• • • • • •'
    });
    const resend = button('', async () => {
      if (await request('code', { email, language: t('zh', 'en') })) {
        input.value = '';
        input.focus();
        wait();
        setStatus(t('新的验证码已发送，之前的已失效。', 'New code sent. The earlier one no longer works.'), 'info');
      }
    }, 'secondary btn-sm');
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

    const targetBar = element('div', '', 'otp-target');
    const targetMail = element('span', email, 'otp-email');
    const changeBtn = button(t('换个邮箱', 'Use another email'), () => { if (!busy) askEmail(email); }, 'btn-text');
    targetBar.append(targetMail, changeBtn);

    const others = element('div', '', 'account-actions otp-actions');
    others.append(resend);

    const submit = async () => {
      const result = await request('verify', { email, code: input.value });
      if (result) {
        showAccount(await onChange(result.email));
      } else if (input.isConnected) input.select();
    };
    input.addEventListener('input', () => { if (/^\s*\d{3}\s?\d{3}\s*$/.test(input.value)) submit(); });

    show('auth', t('查看邮箱', 'Check your email'),
      targetBar,
      element('p', t('验证码 10 分钟内有效。如果没收到，请看看垃圾邮件。',
        'The code works for 10 minutes. If you can’t find it, check your spam folder.'), 'auth-lead'),
      form(submit, label, submitButton(t('登录', 'Sign in'), 'primary auth-submit')),
      others);
    wait();
    input.focus();
  }

  function creditItem({ kind, left, total, until }, renews) {
    const date = day(until);
    const isPro = kind === 'pro';
    const name = isPro ? 'Swash Pro' : t('批改包', 'Review Pack');
    const expiry = isPro && renews
      ? t(`${date}重置`, `Resets ${date}`)
      : t(`${date}到期`, `Expires ${date}`);

    const row = element('div', '', 'credit-item ' + (isPro ? 'is-pro' : 'is-pack') + (left === 0 ? ' is-empty' : ''));
    const top = element('div', '', 'credit-item-top');
    const meta = element('div', '', 'credit-meta');
    const tag = element('span', name, 'credit-tag');
    const when = element('span', expiry, 'credit-date');
    meta.append(tag, when);

    const count = element('span', '', 'credit-count');
    count.append(element('strong', String(left)), ` / ${total}` + t(' 次', ''));
    top.append(meta, count);

    const track = element('div', '', 'credit-track');
    const fill = element('span', '', 'credit-fill');
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((left / total) * 100))) : 0;
    fill.style.width = pct + '%';
    track.append(fill);

    row.append(top, track);
    return row;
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

  function syncBadge(sync, ended) {
    if (!sync.on()) {
      return ended
        ? element('span', t('已结束', 'Ended'), 'status-pill')
        : element('span', t('未开启', 'Off'), 'status-pill');
    }
    const { code } = sync.status();
    if (code === 'done') return element('span', t('已同步', 'Synced'), 'status-pill is-ok');
    if (code === 'syncing' || code === 'waiting') return element('span', t('同步中', 'Syncing'), 'status-pill is-active');
    return element('span', t('需留意', 'Attention'), 'status-pill is-warn');
  }

  // Shown only to accounts with Pro, or within 30 days of it ending.
  function syncSection(account) {
    const sync = getSync();
    if (!sync || !account.pro) return [];
    const ended = account.pro <= Date.now();
    const act = async (task, done) => {
      if (busy) return;
      busy = true;
      setStatus(t('请稍候…', 'One moment…'), 'busy');
      const code = await task();
      busy = false;
      if (!dialog.isConnected) return;
      if (code) setStatus(problem(code), 'error');
      else done();
    };
    const again = () => showAccount(account);

    const card = element('section', '', 'account-section account-card');
    const head = element('div', '', 'section-head');
    const titleWrap = element('div', '', 'section-title-group');
    titleWrap.append(
      svgIcon('M17.5 19H7a4.5 4.5 0 0 1-.8-8.93A6 6 0 0 1 18 11a4 4 0 0 1-.5 8z'),
      element('h3', t('跨设备同步', 'Sync across devices'))
    );
    head.append(titleWrap, syncBadge(sync, ended));
    card.append(head);

    if (ended) {
      card.append(element('p', t(`Pro 已于${day(account.pro)}结束。云端副本保留到${day(account.pro + KEEP)}，之后删除。这个浏览器里的作文不受影响。`,
        `Pro ended on ${day(account.pro)}. Your cloud copy stays until ${day(account.pro + KEEP)} and is then deleted. Essays in this browser are not affected.`), 'section-desc'));
    }

    const actions = element('div', '', 'account-actions');
    if (!sync.on()) {
      if (ended) return [card];
      const { essays, cards } = sync.counts();
      card.append(element('p', t(`开启后，作文、批改和错题会存到你的账号，在其他已登录的设备上也能看到。这个浏览器会上传 ${essays} 篇作文和 ${cards} 条错题。`,
        `Your essays, feedback and practice cards will be stored in your account and appear on your other signed-in devices. This browser will upload ${essays} essay${essays === 1 ? '' : 's'} and ${cards} practice card${cards === 1 ? '' : 's'}.`), 'section-desc'));
      actions.append(button(t('开启同步', 'Turn on sync'), () => act(() => sync.start(), again), 'secondary btn-accent'));
      card.append(actions);
      return [card];
    }

    card.append(element('p', syncState(sync.status()), 'section-desc sync-state'));
    const eraseBtn = button(t('删除云端副本', 'Delete cloud copy'), () => {
      if (busy || !window.confirm(t('立即删除云端的全部作文、批改和错题，包括「最近删除」？所有设备都会停止同步，各浏览器里的作文会保留。',
        'Delete all essays, feedback and practice cards from the cloud now, including recently deleted ones? Every device stops syncing and keeps what is in its browser.'))) return;
      act(() => sync.erase(), again);
    }, 'danger btn-sm sync-erase');

    actions.append(
      button(t('立即同步', 'Sync now'), () => act(() => sync.run(), again), 'secondary btn-sm'),
      button(t('最近删除', 'Recently deleted'), () => act(async () => {
        const items = await sync.deleted();
        if (!items) return 'offline';
        showDeleted(account, items);
      }, () => {}), 'secondary btn-sm'),
      button(t('在这个浏览器关闭', 'Turn off here'), () => {
        if (busy) return;
        sync.off();
        again();
      }, 'btn-sm'),
      eraseBtn
    );
    card.append(actions);
    return [card];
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
        if (code) setStatus(problem(code), 'error');
        else {
          row.remove();
          if (!list.children.length) {
            list.replaceWith(element('div', t('没有最近删除的作文。', 'Nothing was deleted recently.'), 'empty-box'));
          }
          setStatus(t('已恢复到「我的作文」。', 'Recovered to My essays.'), 'ok');
        }
      }, 'secondary btn-sm');
      row.append(label, restore);
      list.append(row);
    }
    const back = button('', () => { if (!busy) showAccount(account); }, 'secondary btn-sm');
    back.append(svgIcon('M19 12H5', 'M11 18l-6-6 6-6'), element('span', t('返回账号', 'Back to account')));
    const footer = element('div', '', 'account-actions');
    footer.append(back);
    show('subview', t('最近删除', 'Recently deleted'),
      items.length ? list : element('div', t('没有最近删除的作文。', 'Nothing was deleted recently.'), 'empty-box'),
      footer);
    back.focus();
  }

  function showAccount(account) {
    const { email, credits = [] } = account;
    const now = Date.now();
    const hasActivePro = Boolean(account.pro && account.pro > now);
    const totalLeft = credits.reduce((sum, item) => sum + (item.until > now ? item.left : 0), 0);

    const signOut = async everywhere => {
      if (await request('signout', { everywhere })) {
        onChange(null);
        dialog.close();
      }
    };

    // 1. Profile + Credits Hero Card
    const hero = element('section', '', 'account-hero');
    const identity = element('div', '', 'account-identity');
    const avatarChar = (email.match(/[a-z0-9]/i)?.[0] ?? 'S').toUpperCase();
    const avatar = element('span', avatarChar, 'account-avatar');
    avatar.setAttribute('aria-hidden', 'true');

    const meta = element('div', '', 'account-identity-meta');
    const emailRow = element('div', '', 'account-email-row');
    emailRow.append(element('span', email, 'account-email'));
    if (hasActivePro) {
      emailRow.append(element('span', 'Swash Pro', 'tier-badge is-pro'));
    } else if (totalLeft > 0) {
      emailRow.append(element('span', t('批改包', 'Review Pack'), 'tier-badge is-pack'));
    }
    const subLabel = getSync()?.on()
      ? t('已登录 · 跨设备同步已开启', 'Signed in · Device sync on')
      : t('已登录此浏览器', 'Signed in on this browser');
    meta.append(emailRow, element('span', subLabel, 'account-sub'));

    const here = button(t('退出登录', 'Sign out'), () => signOut(false), 'secondary btn-sm');
    identity.append(avatar, meta, here);
    hero.append(identity);

    const creditsBox = element('div', '', 'credits-box');
    if (credits.length) {
      const summary = element('div', '', 'credits-summary');
      const totalWrap = element('div', '', 'credits-total-wrap');
      totalWrap.append(
        element('span', t('可用批改额度', 'Available credits'), 'credits-eyebrow'),
        (() => {
          const num = element('div', '', 'credits-figure');
          num.append(element('strong', String(totalLeft), 'credits-total'),
            element('span', t('次', totalLeft === 1 ? 'credit' : 'credits'), 'credits-unit'));
          return num;
        })()
      );
      const rule = element('span', t('≤1,500 词扣 1 次 · 1,501–3,000 词扣 2 次', '1 credit ≤1,500w · 2 credits 1,501–3,000w'), 'credits-rule');
      summary.append(totalWrap, rule);

      const list = element('div', '', 'credits-list');
      list.append(...credits.map(item => creditItem(item, account.plan?.renewsAt)));
      creditsBox.append(summary, list);
    } else {
      creditsBox.append(element('p', t('当前使用每日免费额度 · 每天 1 篇（最多 500 词）',
        'Using daily free allowance · 1 essay per day (up to 500 words)'), 'credits-empty'));
    }
    hero.append(creditsBox);

    // 2. Billing & Sync Sections
    const billing = getBilling();
    const billingNodes = billing?.section(account, {
      wanted: wanted === 'order' ? '' : wanted,
      say: text => setStatus(text, text ? 'busy' : ''),
      close: () => dialog.close(),
      redraw: async () => showAccount(await onChange(email))
    }) ?? [];
    const available = billing && account.checkout && (wanted === 'order' || account.checkoutProducts?.includes(wanted));
    if (wanted && !available && !(wanted === 'pro' && account.plan)) {
      billingNodes.unshift(element('p', t('暂时无法购买，请稍后再试。已有的批改额度不受影响。',
        'Purchases are temporarily unavailable. You can still use your existing review credits.'), 'account-callout is-info'));
    }

    const syncNodes = syncSection(account);

    // 3. Footer: Local Reassurance + Account Utilities
    const footer = element('div', '', 'account-footer');
    const storageNote = element('p', getSync()?.on()
      ? t('退出登录会停止同步，这个浏览器里的作文会留下。', 'Signing out stops syncing. Essays in this browser stay here.')
      : t('退出登录后，这个浏览器里的作文会留下。', 'Your essays stay in this browser when you sign out.'),
    'account-storage-note');

    const utilBar = element('div', '', 'account-utility-bar');
    const utilLeft = element('div', '', 'account-utility-left');
    utilLeft.append(
      button(t('退出所有设备', 'Sign out everywhere'), () => signOut(true), 'btn-sm btn-subtle'),
      exportLink()
    );
    const deleteBtn = button(t('删除账号', 'Delete account'), () => confirmDelete(account), 'danger btn-sm btn-quiet');
    utilBar.append(utilLeft, deleteBtn);
    footer.append(storageNote, utilBar);

    show('account', t('账号', 'Account'), hero, ...billingNodes, ...syncNodes, footer);
    // Bring the requested offer into view without focusing a purchase button after code entry.
    title.focus({ preventScroll: true });
    body.scrollTop = 0;
    if (wanted && !body.querySelector('.billing-banner, .account-callout')) {
      body.querySelector('.offer-card.is-wanted')?.scrollIntoView({ block: 'nearest' });
    }
  }

  function exportLink() {
    const link = element('a', '', 'account-export btn-sm btn-subtle');
    link.href = '/api/account/export';
    link.download = '';
    link.append(
      svgIcon('M12 3v12', 'M8 11l4 4 4-4', 'M4 19h16'),
      element('span', t('导出账号数据', 'Export account data'))
    );
    return link;
  }

  function confirmDelete(account) {
    const { credits = [] } = account;
    const lost = credits.reduce((sum, grant) => sum + grant.left, 0);
    if (busy) return;
    const { label, input } = field(t('输入你的邮箱来确认', 'Type your email address to confirm'), 'email', {
      autocomplete: 'off', maxLength: 254, placeholder: account.email
    });
    const warnBox = element('div', '', 'account-callout is-danger');
    warnBox.append(
      svgIcon('M12 9v4', 'M12 17h.01', 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z'),
      (() => {
        const copy = element('div', '', 'callout-copy');
        copy.append(element('p', t('账号和云端数据会立即删除，无法恢复。这个浏览器里的作文不会被删除。',
          'Your account and everything stored in it are deleted right away and can’t be recovered. Essays in this browser are not deleted.')));
        if (lost) {
          copy.append(element('p', t(`剩余的 ${lost} 次批改额度会一起作废。`,
            `You’ll also lose your ${lost} remaining review credit${lost === 1 ? '' : 's'}.`), 'callout-strong'));
        }
        return copy;
      })()
    );

    const actions = element('div', '', 'account-actions delete-actions');
    actions.append(
      button(t('取消', 'Cancel'), () => { if (!busy) showAccount(account); }, 'secondary'),
      submitButton(t('永久删除', 'Delete permanently'), 'danger-solid')
    );

    show('subview', t('删除账号', 'Delete account'),
      warnBox,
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
