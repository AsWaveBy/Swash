// Buying and managing a plan, inside the account window. Loaded only for accounts that can buy or have bought.
// The checkout page never decides what an account gets: this only waits for the server to say so.
import { button, element } from './ui.js';
import { t } from './i18n.js';

const TEAM = 'hello@aswaveby.com';
const WAIT = 2 * 60000;
const SVG_NS = 'http://www.w3.org/2000/svg';
const isTestToken = token => typeof token === 'string' && token.startsWith('test_');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const day = time => new Date(time).toLocaleDateString(t('zh-CN', 'en-US'), { year: 'numeric', month: 'long', day: 'numeric' });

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

async function ask(path, body) {
  try {
    const response = await fetch('/api/billing/' + path, {
      cache: 'no-store', signal: AbortSignal.timeout(20000),
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json', 'X-Swash-Checkout': 'public' }, body: JSON.stringify(body) })
    });
    const data = await response.json();
    return response.ok ? data : { ...data, code: data.code ?? 'failed' };
  } catch {
    return { code: 'failed' };
  }
}

let script;
let listen;
let identified;
const pwCustomer = id => /^ctm_\w+$/.test(id ?? '') ? { id } : {};

// The provider's script loads on the first purchase, never for visitors. It can be set up only once per page.
function loadCheckout(token, customer) {
  script ??= new Promise((resolve, reject) => {
    const node = element('script');
    node.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    node.onload = () => {
      try {
        if (isTestToken(token)) window.Paddle.Environment.set('sandbox');
        // The provider's own customer number, once there is one, so Retain can tell who is signed in.
        window.Paddle.Initialize({ token, pwCustomer: pwCustomer(customer), eventCallback: event => listen?.(event) });
        identified = customer;
        resolve(window.Paddle);
      } catch {
        node.remove();
        script = undefined;
        reject(new Error('checkout_init'));
      }
    };
    node.onerror = () => {
      node.remove();
      script = undefined;
      reject(new Error('checkout_script'));
    };
    document.head.append(node);
  });
  return script;
}

function explain(code) {
  return {
    checkout_auth: t('结账服务授权失败。请联系支持，无需重复点击。', 'Checkout authorization failed. Please contact support instead of retrying.'),
    checkout_create: t('结账服务未能创建订单。请稍后再试。', 'The checkout service couldn’t create the order. Please try again later.'),
    checkout_read: t('暂时无法读取已有订单。请稍后再试。', 'Your existing order couldn’t be loaded. Please try again later.'),
    checkout_mismatch: t('订单信息核对失败。请联系支持，无需重复下单。', 'The order details didn’t match. Please contact support before trying again.'),
    checkout_save: t('订单未能保存。请联系支持，无需重复下单。', 'The order couldn’t be saved. Please contact support before trying again.'),
    checkout_script: t('无法加载 Paddle 结账脚本。请检查网络和浏览器拦截设置。', 'Paddle couldn’t load. Check your connection and browser blockers.'),
    checkout_init: t('Paddle 初始化失败。请刷新页面后再试。', 'Paddle couldn’t start. Refresh the page and try again.'),
    checkout_open: t('Paddle 无法打开结账弹窗。请稍后再试。', 'Paddle couldn’t open checkout. Please try again later.'),
    invalid_order: t('无法继续这笔订单。请检查登录账号和付款链接。', 'This order can’t be opened. Check your account and payment link.'),
    has_pro: t('你已经订阅了 Pro。要改动请点「管理订阅」。', 'You already have Pro. Use Manage subscription to change it.'),
    signed_out: t('登录已过期，请重新登录。', 'You’ve been signed out. Sign in again.'),
    closed: t('暂时无法购买，请稍后再试。', 'Purchases are temporarily unavailable. Please try again later.')
  }[code] ?? t('暂时无法打开结账页，请过一会儿再试。', 'Checkout couldn’t open. Try again in a moment.');
}

const waiting = () => t('付款已提交，正在确认到账…', 'Payment submitted. Waiting for confirmation…');

// reopen shows the account window again.
export function createBilling(reopen, paymentLink) {
  let notice = null; // { text, order, tone }: shown the next time the window opens
  let busy = false;
  let owner;

  function identify({ email, customer }) {
    if (owner !== email) notice = null;
    owner = email;
    if (script) {
      script.then(paddle => {
        if (owner !== email || customer === identified) return;
        paddle.Update({ pwCustomer: pwCustomer(customer) });
        identified = customer;
      }).catch(() => {});
    }
  }

  // Completion may arrive without a separate closed event. A failed card can still be retried.
  function visit(paddle, options) {
    return new Promise(resolve => {
      let failed = false;
      const end = result => {
        listen = null;
        resolve(result);
      };
      listen = ({ name }) => {
        if (name === 'checkout.completed' || name === 'checkout.error' || name === 'checkout.payment.error') {
          end(name === 'checkout.completed' ? 'paid' : 'error');
          paddle.Checkout.close();
        } else if (name === 'checkout.payment.failed') failed = true;
        else if (name === 'checkout.closed') end(failed ? 'failed' : 'closed');
      };
      try {
        paddle.Checkout.open(options);
      } catch {
        end('error');
      }
    });
  }

  async function buy(request, tools) {
    if (busy) return;
    busy = true;
    tools.say(t('请稍候…', 'One moment…'));
    try {
      const { code, order, email } = await ask('checkout', request);
      if (owner !== tools.email || !tools.heading.isConnected) return;
      if (code === 'processing') {
        notice = { text: waiting(), order, tone: 'pending' };
        return tools.redraw();
      }
      if (code || !order || email !== tools.email || (request.order && request.order !== order)) {
        notice = { text: explain(code === 'not_found' ? 'invalid_order' : code), tone: 'warn' };
        return tools.redraw();
      }
      let paddle;
      try {
        paddle = await loadCheckout(tools.token, tools.customer);
      } catch (error) {
        if (owner !== tools.email || !tools.heading.isConnected) return;
        notice = { text: explain(error.message === 'checkout_script' ? 'checkout_script' : 'checkout_init'), tone: 'warn' };
        return tools.redraw();
      }
      if (owner !== tools.email || !tools.heading.isConnected) return;
      // An open modal window would cover the checkout.
      tools.close();
      const result = await visit(paddle, {
        transactionId: order, customer: { email },
        settings: { displayMode: 'overlay', variant: 'one-page', locale: t('zh-Hans', 'en'), showAddDiscounts: tools.liveTest,
          theme: (document.body ? document.body.classList.contains('dark') : matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light' }
      });
      if (owner !== tools.email) return;
      if (result === 'paid') notice = { text: waiting(), order, tone: 'pending' };
      else if (result === 'closed') notice = { text: t('已关闭结账，没有付款。', 'You closed checkout without paying.'), tone: 'neutral' };
      else if (result === 'failed') notice = { text: t('付款未成功，批改额度没有变化。', 'Payment failed. Your credit balance hasn’t changed.'), tone: 'warn' };
      else notice = { text: explain('checkout_open'), tone: 'warn' };
      await reopen();
    } catch {
      if (owner !== tools.email) return;
      notice = { text: explain('failed'), tone: 'warn' };
      return tools.redraw();
    } finally {
      busy = false;
    }
  }

  // Asks until the payment has reached the account. Closing the window stops it, opening it again goes on.
  async function follow({ order }, banner, textNode, tools) {
    const until = Date.now() + WAIT;
    await pause(0);
    while (banner.isConnected && notice?.order === order) {
      const { state } = await ask('order?id=' + encodeURIComponent(order));
      if (!banner.isConnected || notice?.order !== order) return;
      if (state === 'done') {
        notice = { text: t('已到账，可以用了。', 'All set. Your review credits are ready.'), tone: 'success' };
        return tools.redraw();
      }
      if (state === 'review' || Date.now() > until) {
        notice = null;
        banner.className = 'billing-banner is-warn';
        textNode.textContent = state === 'review'
          ? t(`付款已收到，还需要人工核对。请写信到 ${TEAM}，附上订单号 ${order}。`, `We have your payment but need to check it by hand. Email ${TEAM} with order ${order}.`)
          : t(`还没有收到付款确认，不用再付一次。过几分钟再打开这里看看，一直没到账就写信到 ${TEAM}。`, `Confirmation is taking longer than usual. Don’t pay again. Check back here in a few minutes, or email ${TEAM}.`);
        return;
      }
      await pause(1500);
    }
  }

  // Whatever is changed there shows here once the reader comes back.
  function page(text, to, tools) {
    const link = element('a', '', 'portal-chip');
    link.href = '/api/billing/portal?to=' + to;
    link.target = '_blank';
    link.rel = 'noopener';
    link.append(element('span', text), svgIcon('M7 17L17 7', 'M9 7h8v8'));
    link.addEventListener('click', () => addEventListener('focus', () => { if (link.isConnected) tools.redraw(); }, { once: true }));
    return link;
  }

  function planText({ status, renewsAt, cancelAt }, pro) {
    if (status === 'pending') return t('已收到 Pro 付款，正在同步续费信息。', 'We’ve received your Pro payment and are syncing your renewal details.');
    if (cancelAt) return t(`已取消续费，Pro 可以用到${day(cancelAt)}。批改包不受影响。`, `Your subscription is canceled. Pro works until ${day(cancelAt)}. Review Packs aren’t affected.`);
    if (status === 'past_due') {
      return t('这次续费没有扣款成功。更新付款方式，扣款成功后就有新一期的 40 次额度。', 'Your renewal payment didn’t go through. Update your payment method, and your next 40 credits arrive once it does.')
        + (pro > Date.now() ? t(`同步还可以用到${day(pro)}。`, ` Sync keeps working until ${day(pro)}.`) : '');
    }
    if (status === 'paused') return t('订阅已暂停，暂停期间不扣款。', 'Your subscription is paused. You aren’t charged while it’s paused.');
    if (!renewsAt) return t('已订阅 Swash Pro。', 'You’re subscribed to Swash Pro.');
    return t(`Swash Pro 订阅中，${day(renewsAt)}自动续费。`, `You’re subscribed to Swash Pro. It renews on ${day(renewsAt)}.`);
  }

  function offerCard({ title, badge, price, term, points, label, product, primary }, tools) {
    const card = element('div', '', 'offer-card' + (product === tools.wanted ? ' is-wanted' : ''));
    const top = element('div', '', 'offer-top');
    const heading = element('div', '', 'offer-heading');
    heading.append(
      element('strong', title, 'offer-title'),
      element('span', badge, 'offer-badge' + (product === 'pro' ? ' is-pro' : ''))
    );
    const pricing = element('div', '', 'offer-price');
    pricing.append(element('span', price, 'price-amount'), element('span', term, 'price-term'));
    top.append(heading, pricing);

    const list = element('ul', '', 'offer-features');
    for (const point of points) {
      const li = element('li');
      li.append(svgIcon('M20 6L9 17l-5-5'), element('span', point));
      list.append(li);
    }

    const action = button(label, () => buy({ product }, tools), (primary ? 'primary' : 'secondary') + ' offer-btn');
    action.dataset.product = product;
    card.append(top, list, action);
    return card;
  }

  // tools: say(text), close(), redraw() with fresh data, wanted
  function section(account, tools) {
    // Older Workers only offered checkout to testers. A live token alone does not mean public sales.
    const { plan, pro, email, checkout, checkoutMode = 'testers', checkoutProducts = [], customer, receipts } = account;
    if (!plan && !checkout && !receipts) return [];

    const head = element('div', '', 'section-head billing-head');
    head.append(element('h3', t('订阅与购买', 'Plan and purchases')));
    if (!plan && receipts) {
      head.append(page(t('账单和收据', 'Bills and receipts'), 'manage', tools));
    }
    const nodes = [head];

    const liveTest = checkoutMode === 'testers' && Boolean(checkout?.startsWith('live_'));
    Object.assign(tools, { token: checkout, customer, email, heading: head, liveTest });

    // Nothing more to buy until this payment is settled.
    const settling = Boolean(notice?.order);
    if (notice) {
      const tone = notice.tone || (settling ? 'pending' : 'info');
      const banner = element('div', '', 'billing-banner is-' + tone);
      banner.setAttribute('role', 'status');
      if (tone === 'success') banner.append(svgIcon('M20 6L9 17l-5-5'));
      else if (tone === 'pending') banner.append(element('span', '', 'banner-spinner'));
      else banner.append(svgIcon('M12 8v4', 'M12 16h.01', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'));
      const textNode = element('p', notice.text);
      banner.append(textNode);
      nodes.push(banner);
      if (settling) follow(notice, banner, textNode, tools);
      else notice = null;
    }

    if (plan) {
      const planCard = element('div', '', 'plan-status-card' + (plan.status === 'past_due' ? ' is-past-due' : ''));
      planCard.append(element('p', planText(plan, pro), 'plan-status-text'));
      const links = element('div', '', 'portal-links');
      links.append(
        page(t('管理订阅', 'Manage subscription'), 'manage', tools),
        page(t('更新付款方式', 'Update payment method'), 'card', tools)
      );
      if (!plan.cancelAt) links.append(page(t('取消订阅', 'Cancel subscription'), 'cancel', tools));
      planCard.append(links);
      nodes.push(planCard);
    }

    if (checkout && paymentLink) {
      const order = paymentLink;
      paymentLink = '';
      queueMicrotask(() => buy({ order }, tools));
    }

    const terms = element('div', '', 'billing-terms');

    if (checkout && checkoutProducts.length && !settling) {
      const isSandbox = isTestToken(checkout);
      if (isSandbox || liveTest) {
        const envBox = element('div', '', 'account-callout ' + (isSandbox ? 'is-info' : 'is-warn'));
        envBox.append(
          svgIcon('M12 8v4', 'M12 16h.01', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'),
          element('p', isSandbox
            ? t('这是测试结账，只能用测试卡，不会真的扣款。', 'This is a test checkout. It takes test cards only and charges nothing.')
            : t('内部测试使用真实结账。请输入测试折扣码，确认总额为 $0 后再完成订单。', 'This internal test uses live checkout. Enter the test discount code and complete the order only if the total is $0.'))
        );
        nodes.push(envBox);
      }

      const showPro = !plan && checkoutProducts.includes('pro');
      const showPack = checkoutProducts.includes('pack');

      if (showPro) {
        nodes.push(offerCard({
          title: 'Swash Pro',
          badge: t('自动续费 · 随时取消', 'Auto-renews · Cancel anytime'),
          price: '$6.99',
          term: t('/ 月', '/ mo'),
          points: [
            t('每月 40 次批改额度，含跨设备同步及结构、衔接、语气总评', '40 review credits a month, plus device sync and structure, flow & tone notes'),
            t('单篇最多 3,000 词（1,500 词内扣 1 次，1,501–3,000 词扣 2 次）', 'Up to 3,000 words each (1 credit up to 1,500 words; 2 for 1,501–3,000)')
          ],
          label: t('订阅 Pro', 'Subscribe to Pro'),
          product: 'pro',
          primary: tools.wanted ? tools.wanted === 'pro' : true
        }, tools));
      }

      if (showPack) {
        nodes.push(offerCard({
          title: t('批改包', 'Review Pack'),
          badge: t('一次付清 · 不续费', 'One-time · Never renews'),
          price: '$9.90',
          term: t('12 个月有效', 'Valid 12 mos'),
          points: [
            t('30 次批改额度，购买后 12 个月内有效，含结构、衔接、语气总评', '30 review credits, valid for 12 months, with structure, flow & tone notes'),
            t('单篇最多 3,000 词（1,500 词内扣 1 次，1,501–3,000 词扣 2 次）', 'Up to 3,000 words each (1 credit up to 1,500 words; 2 for 1,501–3,000)')
          ],
          label: t('购买批改包', 'Buy Review Pack'),
          product: 'pack',
          primary: tools.wanted ? tools.wanted === 'pack' : !showPro
        }, tools));
      }

      terms.append(element('p', t('批改失败不扣次数。美元标价与结算，结账前显示含税总额；支持银行卡、PayPal、Apple Pay、Google Pay（电脑端购买批改包另支持微信支付）。',
        'Failed reviews use no credits. Priced and billed in USD; any tax is shown before you pay. Cards, PayPal, Apple Pay and Google Pay accepted (plus WeChat Pay for Review Packs on desktop in China).')));
    }

    const refund = element('p', t('付款或续费后 14 天内可以全额退款（含已付税款），不用说明理由。可通过收据中的订单链接申请，或写信到 ',
      'You can get a full refund (including any tax paid) within 14 days of a purchase or renewal, no reason needed. Use the order link in your receipt or email '));
    const mail = element('a', TEAM);
    mail.href = `mailto:${TEAM}?subject=${encodeURIComponent(t('Swash 退款申请', 'Swash refund request'))}`;
    refund.append(mail, t('，2 个工作日内回复。', ' and you’ll hear back within 2 business days.'));
    terms.append(refund);
    nodes.push(terms);

    return nodes;
  }

  return { section, identify };
}
