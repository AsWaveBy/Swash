import { categories, categoryLabel, classify } from './categories.js?v=1.4';
import { essayTitle } from './essay.js?v=1.4';
import { locale, t } from './i18n.js';
import { startPractice } from './practice.js?v=1.4';
import { cardStatus } from './schedule.js';
import { button, element } from './ui.js';

const pageSize = 10;

function reviewTime(time) {
  return new Date(time).toLocaleString(locale(), {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

function nextReview(time) {
  const date = reviewTime(time);
  return t(`下次复习时间是 ${date}。`, `Your next review is on ${date}.`);
}

function mountList({ state, cards, feedbackElement, save }) {
  const filters = element('div', '', 'card-filters');
  const statuses = { due: t('已到期', 'Due'), scheduled: t('已安排', 'Scheduled'), mastered: t('已掌握', 'Mastered') };
  const status = select('cardStatus', t('状态', 'Status'), t('全部状态', 'All statuses'), statuses);
  const category = select('cardCategory', t('类别', 'Category'), t('全部类别', 'All categories'),
    Object.fromEntries(categories.map(name => [name, categoryLabel(name)])));
  const severity = select('cardSeverity', t('类型', 'Type'), t('全部类型', 'All types'), {
    error: t('明确错误', 'Error'), suggestion: t('可选表达', 'Optional edit')
  });
  const count = element('p');
  count.setAttribute('role', 'status');
  const pager = element('div', '', 'card-pager');
  const previous = button(t('上一页', 'Previous'), () => go(-1), 'secondary');
  const next = button(t('下一页', 'Next'), () => go(1), 'secondary');
  const position = element('span');
  pager.append(previous, position, next);
  cards.before(filters, count);
  cards.after(pager);
  let page = 0;

  function select(id, label, all, options) {
    const node = element('select');
    node.id = id;
    node.setAttribute('aria-label', label);
    node.add(new Option(all, ''));
    for (const [key, name] of Object.entries(options)) node.add(new Option(name, key));
    node.addEventListener('change', () => {
      page = 0;
      render();
    });
    filters.append(node);
    return node;
  }

  function go(offset) {
    page += offset;
    render();
    cards.querySelector('h3')?.focus();
  }

  function render(now = Date.now()) {
    let matching = state.cards;
    if (status.value || severity.value || category.value) {
      matching = state.cards.filter(card =>
        (!status.value || cardStatus(card, now) === status.value)
        && (!severity.value || card.severity === severity.value)
        && (!category.value || classify(card.message).category === category.value));
    }
    const pages = Math.ceil(matching.length / pageSize);
    page = Math.max(0, Math.min(page, pages - 1));
    pager.hidden = pages <= 1;
    position.textContent = pages ? `${page + 1} / ${pages}` : '';
    previous.disabled = !page;
    next.disabled = page + 1 >= pages;
    count.textContent = matching.length
      ? t(`共 ${matching.length} 条。类别按讲解粗分。`,
        `${matching.length} ${matching.length === 1 ? 'card' : 'cards'}. Categories are estimated from the explanations.`)
      : t('没有符合条件的收藏，换个筛选条件试试。', 'No cards match. Try another filter.');
    const focused = Array.from(cards.querySelectorAll('button')).indexOf(document.activeElement);
    const start = page * pageSize;
    const visible = matching.slice(start, start + pageSize);
    cards.replaceChildren(...visible.map(card => row(card, now)));
    if (focused >= 0) {
      const buttons = cards.querySelectorAll('button');
      (buttons[Math.min(focused, buttons.length - 1)] || status).focus();
    }
  }

  function row(card, now) {
    const item = feedbackElement(card);
    item.querySelector('.bookmark').remove();
    const heading = item.querySelector('h3');
    const progress = cardStatus(card, now);
    heading.tabIndex = -1;
    heading.append(' · ' + categoryLabel(classify(card.message).category) + ' · ' + statuses[progress]);
    const doc = state.essays.find(essay => essay.id === card.essayId);
    const schedule = progress === 'scheduled' ? t(' · 下次复习 ', ' · Due ') + reviewTime(card.dueAt) : '';
    const name = essayTitle(doc);
    item.querySelector('p').after(element('p', t(`来自「${name}」`, `From “${name}”`) + schedule));
    const mastered = button(card.mastered ? t('恢复复习', 'Resume practice') : t('标记已掌握', 'Mark as mastered'), () => {
      card.mastered = !card.mastered;
      delete card.stage;
      delete card.dueAt;
      save();
    });
    const remove = button(t('移除', 'Remove'), () => {
      const index = state.cards.indexOf(card);
      if (index < 0) return;
      state.cards.splice(index, 1);
      save();
    }, 'danger');
    item.querySelector('.issue-actions').replaceChildren(mastered, remove);
    return item;
  }

  function clear() {
    filters.remove();
    count.remove();
    pager.remove();
    cards.replaceChildren();
  }

  render();
  return { render, clear };
}

// The native close event can arrive after the same dialog has reopened.
let session;

export function openNotebook({ library, notify, feedbackElement, onChange }) {
  const { state } = library;
  const notebook = document.querySelector('#notebook');
  if (notebook.open) return session?.refresh;
  session?.clear();
  const summary = notebook.querySelector('#cardSummary');
  const root = notebook.querySelector('#practice');
  const details = notebook.querySelector('#savedCards');
  const cards = notebook.querySelector('#cards');
  const title = notebook.querySelector('#cardsTitle');
  const warning = element('p', '', 'practice-warning');
  warning.setAttribute('role', 'alert');
  root.before(warning);
  const row = element('div', '', 'practice-row');
  const launch = button('', start);
  const hint = element('p');
  row.append(launch, hint);
  let list;
  let practicing = false;
  let result;
  let lastDue;

  function toggle() {
    if (details.open && !details.hidden && notebook.open) {
      list ??= mountList({ state, cards, feedbackElement, save });
    } else {
      list?.clear();
      list = null;
    }
  }

  async function save() {
    onChange();
    refresh(true);
    const saved = await library.save();
    const message = t('错题本的更改未能保存，刷新后可能丢失。', 'Your changes could not be saved. Refreshing may lose them.');
    if (!saved && !warning.isConnected) notify(message);
    warning.textContent = saved ? '' : message;
  }

  // The app owns the one due timer. Never rebuild the active question on a
  // timer or visibility change, even if more cards have become due.
  function refresh(force = false) {
    if (practicing || !notebook.open) return;
    const now = Date.now();
    const counts = { due: 0, scheduled: 0, mastered: 0 };
    let next = Infinity;
    for (const card of state.cards) {
      const status = cardStatus(card, now);
      counts[status]++;
      if (status === 'scheduled') next = Math.min(next, card.dueAt);
    }
    const { due, scheduled, mastered } = counts;
    if (result) {
      result.textContent = due ? t('还有到期的错题，可以返回继续复习。', 'More cards are due. Go back to keep practicing.')
        : scheduled ? nextReview(next) : t('所有收藏都已掌握。', 'You’ve mastered all your cards.');
      return;
    }
    details.hidden = !state.cards.length;
    summary.textContent = details.hidden
      ? t('批改后，点建议旁的「收藏」，就能在这里复习原句、改法和原因。',
        'After a review, select Save next to a suggestion to practice it here.')
      : t(`已到期 ${due} 条 · 已安排 ${scheduled} 条 · 已掌握 ${mastered} 条`,
        `${due} due · ${scheduled} scheduled · ${mastered} mastered`);
    row.hidden = !due && !scheduled;
    if (!row.hidden) {
      launch.className = due ? 'primary' : 'secondary';
      launch.textContent = due ? t(`开始复习 · ${due} 条`, `Start practice · ${due}`) : t('提前复习', 'Practice early');
      hint.textContent = due ? t('先自己改写，再看建议。不占批改额度。',
        'Try a rewrite before you check the suggestion. Practice never uses your daily review.') : nextReview(next);
    }
    if (details.hidden && details.open) {
      details.open = false;
      toggle();
      title.focus();
    } else if (force || due !== lastDue) {
      list?.render(now);
    }
    lastDue = due;
  }

  function back() {
    practicing = summary.hidden = false;
    result = null;
    root.replaceChildren(row);
    refresh();
    (row.hidden ? title : launch).focus();
    notebook.scrollTop = 0;
  }

  function finish(count) {
    practicing = false;
    const page = element('div', '', 'practice-page');
    const heading = element('h3', t(`本轮已复习 ${count} 条`, `You practiced ${count} ${count === 1 ? 'card' : 'cards'}`));
    heading.id = 'practiceResult';
    result = element('p');
    result.setAttribute('role', 'status');
    const done = button(t('返回错题本', 'Back to practice'), back, 'secondary');
    done.setAttribute('aria-describedby', heading.id);
    page.append(heading, result, done);
    root.replaceChildren(page);
    refresh();
    done.focus();
  }

  function start() {
    const now = Date.now();
    const due = state.cards.filter(card => cardStatus(card, now) === 'due');
    const queue = due.length ? due : state.cards.filter(card => !card.mastered);
    queue.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    practicing = summary.hidden = details.hidden = true;
    details.open = false;
    toggle();
    startPractice({ notebook, root, queue, back, save, finish });
  }

  function clear() {
    if (notebook.open) return;
    session = null;
    notebook.removeEventListener('close', clear);
    details.removeEventListener('toggle', toggle);
    details.open = false;
    toggle();
    warning.remove();
    root.replaceChildren();
    summary.hidden = false;
    summary.textContent = '';
    result = null;
  }

  session = { refresh, clear };
  details.addEventListener('toggle', toggle);
  notebook.addEventListener('close', clear);
  root.replaceChildren(row);
  notebook.showModal();
  notebook.scrollTop = 0;
  refresh();
  return refresh;
}
