// Buying and managing a plan, inside the account window. Loaded only for accounts that can buy or have bought.
// The checkout page never decides what an account gets: this only waits for the server to say so.
import { button, element } from './ui.js';
import { t } from './i18n.js';

const TEAM = 'hello@aswaveby.com';
const WAIT = 2 * 60000;
const isTestToken = token => typeof token === 'string' && token.startsWith('test_');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const day = time => new Date(time).toLocaleDateString(t('zh-CN', 'en-US'), { year: 'numeric', month: 'long', day: 'numeric' });

async function ask(path, body) {
  try {
    const response = await fetch('/api/billing/' + path, {
      cache: 'no-store', signal: AbortSignal.timeout(20000),
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    });
    const data = await response.json();
    return response.ok ? data : { ...data, code: data.code ?? 'failed' };
  } catch {
    return { code: 'failed' };
  }
}

let script;
let listen;
// The provider's script loads on the first purchase, never for visitors. It can be set up only once per page.
function loadCheckout(token, customer) {
  script ??= new Promise((resolve, reject) => {
    const node = element('script');
    node.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    node.onload = () => {
      try {
        if (isTestToken(token)) window.Paddle.Environment.set('sandbox');
        // The provider's own customer number, once there is one, so Retain can tell who is signed in.
        window.Paddle.Initialize({ token, pwCustomer: customer ? { id: customer } : {}, eventCallback: event => listen?.(event) });
        resolve(window.Paddle);
      } catch (error) {
        reject(error);
      }
    };
    node.onerror = () => {
      node.remove();
      script = undefined;
      reject(new Error('script'));
    };
    document.head.append(node);
  });
  return script;
}

function explain(code) {
  return {
    has_pro: t('你已经订阅了 Pro。要改动请点「管理订阅」。', 'You already have Pro. Use Manage subscription to change it.'),
    signed_out: t('登录已过期，请重新登录。', 'You’ve been signed out. Sign in again.'),
    closed: t('现在还不能购买。', 'Purchases aren’t open yet.')
  }[code] ?? t('结账页没有打开，也没有扣款。请过一会儿再试。', 'Checkout didn’t open and you weren’t charged. Try again in a moment.');
}

const waiting = () => t('付款已提交，正在确认到账…', 'Payment submitted. Waiting for confirmation…');

// reopen shows the account window again.
export function createBilling(reopen) {
  let notice = null; // { text, order }: shown the next time the window opens
  let busy = false;

  // Resolves once the checkout has closed.
  function visit(start) {
    return new Promise(resolve => {
      let paid = false;
      let failed = false;
      listen = ({ name }) => {
        if (name === 'checkout.completed') {
          paid = true;
          window.Paddle.Checkout.close();
        } else if (name === 'checkout.payment.failed' || name === 'checkout.error') failed = true;
        if (name === 'checkout.closed') {
          listen = null;
          resolve({ paid, failed });
        }
      };
      start();
    });
  }

  function finish(order, { paid, failed }) {
    notice = paid ? { text: waiting(), order }
      : { text: failed ? t('这次付款没有成功，次数没有变化。可以换一张卡再试。', 'The payment didn’t go through and nothing was added. You can try another card.')
        : t('已关闭结账，没有付款。', 'You closed checkout without paying.') };
    return reopen();
  }

  async function buy(product, tools) {
    if (busy) return;
    busy = true;
    tools.say(t('请稍候…', 'One moment…'));
    try {
      const { code, order, email } = await ask('checkout', { product });
      if (code === 'processing') {
        notice = { text: waiting(), order };
        return tools.redraw();
      }
      if (code === 'has_pro') {
        notice = { text: explain(code) };
        return tools.redraw();
      }
      if (code) return tools.say(explain(code));
      const paddle = await loadCheckout(tools.token, tools.customer);
      // An open modal window would cover the checkout.
      tools.close();
      busy = false;
      const result = await visit(() => paddle.Checkout.open({
        transactionId: order, customer: { email },
        settings: { displayMode: 'overlay', variant: 'one-page', locale: t('zh-Hans', 'en'), showAddDiscounts: false,
          theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' }
      }));
      await finish(order, result);
    } catch {
      tools.say(explain('failed'));
    } finally {
      busy = false;
    }
  }

  // Asks until the payment has reached the account. Closing the window stops it, opening it again goes on.
  async function follow({ order }, node, tools) {
    const until = Date.now() + WAIT;
    await pause(0);
    while (node.isConnected) {
      const { state } = await ask('order?id=' + encodeURIComponent(order));
      if (state === 'done') {
        notice = { text: t('已到账，可以用了。', 'All set. Your reviews are ready.') };
        return tools.redraw();
      }
      if (state === 'review' || Date.now() > until) {
        notice = null;
        node.textContent = state === 'review'
          ? t(`付款已收到，还需要人工核对。请写信到 ${TEAM}，附上订单号 ${order}。`, `We have your payment but need to check it by hand. Email ${TEAM} with order ${order}.`)
          : t(`还没有收到付款确认，不用再付一次。过几分钟再打开这里看看，一直没到账就写信到 ${TEAM}。`, `Confirmation is taking longer than usual. Don’t pay again. Check back here in a few minutes, or email ${TEAM}.`);
        return;
      }
      await pause(1500);
    }
  }

  // Whatever is changed there shows here once the reader comes back.
  function page(text, to, tools) {
    const link = element('a', text, 'account-export');
    link.href = '/api/billing/portal?to=' + to;
    link.target = '_blank';
    link.rel = 'noopener';
    link.addEventListener('click', () => addEventListener('focus', () => { if (link.isConnected) tools.redraw(); }, { once: true }));
    return link;
  }

  function planText({ status, renewsAt, cancelAt }, pro) {
    if (cancelAt) return t(`已取消续费，Pro 可以用到${day(cancelAt)}。批改包不受影响。`, `Your subscription is canceled. Pro works until ${day(cancelAt)}. Review Packs aren’t affected.`);
    if (status === 'past_due') {
      return t('这次续费没有扣款成功。更新付款方式，扣款成功后就有新一期的 40 次。', 'Your renewal payment didn’t go through. Update your payment method, and your next 40 reviews arrive once it does.')
        + (pro > Date.now() ? t(`同步还可以用到${day(pro)}。`, ` Sync keeps working until ${day(pro)}.`) : '');
    }
    if (status === 'paused') return t('订阅已暂停，暂停期间不扣款。', 'Your subscription is paused. You aren’t charged while it’s paused.');
    return t(`Swash Pro 订阅中，${day(renewsAt)}自动续费。`, `You’re subscribed to Swash Pro. It renews on ${day(renewsAt)}.`);
  }

  function offer(title, text, label, product, tools) {
    const row = element('div', '', 'offer');
    const copy = element('p');
    copy.append(element('strong', title), text);
    const action = button(label, () => buy(product, tools), product === tools.wanted ? 'primary' : 'secondary');
    action.dataset.product = product;
    row.append(copy, action);
    return row;
  }

  // tools: say(text), close(), redraw() with fresh data, wanted
  function section(account, tools) {
    const { plan, pro, checkout, customer, receipts } = account;
    if (!plan && !checkout && !receipts) return [];
    Object.assign(tools, { token: checkout, customer });
    const nodes = [element('h3', t('订阅与购买', 'Plan and purchases'))];
    // Nothing more to buy until this payment is settled.
    const settling = Boolean(notice?.order);
    if (notice) {
      const note = element('p', notice.text, 'account-email');
      note.setAttribute('role', 'status');
      nodes.push(note);
      if (settling) follow(notice, note, tools);
      else notice = null;
    }
    if (plan) nodes.push(element('p', planText(plan, pro)));
    if (plan || receipts) {
      const links = element('div', '', 'account-links');
      if (plan) links.append(page(t('管理订阅', 'Manage subscription'), 'manage', tools), page(t('更新付款方式', 'Update payment method'), 'card', tools));
      if (plan && !plan.cancelAt) links.append(page(t('取消订阅', 'Cancel subscription'), 'cancel', tools));
      if (!plan) links.append(page(t('账单和收据', 'Bills and receipts'), 'manage', tools));
      nodes.push(links);
    }
    if (checkout && !settling) {
      if (isTestToken(checkout)) {
        nodes.push(element('p', t('这是测试结账，只能用测试卡，不会真的扣款。', 'This is a test checkout. It takes test cards only and charges nothing.')));
      }
      if (!plan) nodes.push(offer('Swash Pro', t('，每月 $6.99，自动续费，随时可以取消。每月 40 次批改，单篇最多 3,000 词（1,500 词内扣 1 次，1,501–3,000 词扣 2 次）。', ', $6.99 a month. Renews automatically, cancel any time. 40 reviews a month, up to 3,000 words each (1 review up to 1,500 words; 2 for 1,501–3,000).'),
        t('订阅 Pro', 'Get Pro'), 'pro', tools));
      nodes.push(offer(t('批改包', 'Review Pack'), t('，$9.90 一次付清，不续费。30 次批改，单篇最多 3,000 词（1,500 词内扣 1 次，1,501–3,000 词扣 2 次），购买后 12 个月内有效。', ', $9.90 once, never renews. 30 reviews, up to 3,000 words each (1 review up to 1,500 words; 2 for 1,501–3,000), valid for 12 months.'),
        t('购买批改包', 'Buy a pack'), 'pack', tools),
      element('p', t('批改失败不扣次数。标价是美元，结账时可能另加税费，确认付款前会显示总额。', 'Failed reviews don’t count. Prices are in US dollars. Tax may be added at checkout, and you’ll see the total before you pay.'), 'note'));
    }
    const refund = element('p', t('付款或续费后 14 天内可以全额退款（含已付税款），不用说明理由。可通过收据中的订单链接申请，或写信到 ', 'You can get a full refund (including any tax paid) within 14 days of a purchase or renewal, no reason needed. Use the order link in your receipt or email '), 'note');
    const mail = element('a', TEAM);
    mail.href = `mailto:${TEAM}?subject=${encodeURIComponent(t('Swash 退款申请', 'Swash refund request'))}`;
    refund.append(mail, t('，2 个工作日内回复。', ' and you’ll hear back within 2 business days.'));
    return [...nodes, refund];
  }

  // A payment link from an email. The provider's script opens it by itself from the address.
  async function resume(order, token, customer) {
    const visited = visit(() => {});
    await loadCheckout(token, customer);
    history.replaceState(null, '', location.pathname);
    await finish(order, await visited);
  }

  return { section, resume };
}
