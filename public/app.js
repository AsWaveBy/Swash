import { getWordSuggestion } from './completion.js';
import { DAILY_CALLS, MAX_BYTES, MAX_ISSUES, MAX_WORDS, inputError, wordCount } from './limits.js';
import { newEssay, newLibrary, essayTitle } from './essay.js';
import { openLibrary } from './library.js';
import { receiveReview, editText, decide, undo, canUndo } from './actions.js';
import { levels, scenes } from './scenes.js';
import { setupBackup } from './backup.js';
import { setupPractice } from './practice.js';
import { setupExport } from './export.js';

const $ = selector => document.querySelector(selector);
const editor = $('#editor');
const mirror = $('#editorMirror');
const exampleText = `During my first chemistry experiment, I watched a clear liquid turn bright blue. I was so excited that I forgot to look at the clock.

Later, our teacher asked how long the color change had taken. I didn't wrote down the time. Neither did my lab partner.

We tried again. This time, my partner watched the liquid while I watched the clock.

I still remember the color. For the exact time, I can just open my notebook.`;

function newExample() {
  const issues = [
    {
      severity: 'error',
      quote: "I didn't wrote down the time.",
      replacement: "I didn't write down the time.",
      message: "助动词“didn't”后应使用动词原形“write”。"
    }, {
      severity: 'suggestion',
      quote: 'For the exact time, I can just open my notebook.',
      replacement: 'If I need the exact time, I can just open my notebook.',
      message: '原句开头搭配略显生硬，改为条件句更自然，也能清楚表达需要准确时间时可查笔记。'
    }
  ];
  for (const issue of issues) {
    issue.start = exampleText.indexOf(issue.quote);
    issue.end = issue.start + issue.quote.length;
  }
  const doc = newEssay(exampleText);
  doc.title = 'My first chemistry experiment';
  receiveReview(doc, exampleText, doc.version, issues);
  return doc;
}

let example = newExample();
let current;
let pending;
let saveError = '';
let quota = null;
let checking = false;
let toastTimer;

function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 2600);
}

function renderSaveStatus() {
  const personal = current !== example;
  $('#saveError').textContent = personal ? saveError : '';
  $('#saveStatus').textContent = !personal ? '本地示例' : saveError ? '未保存'
    : current?.text ? '已保存在此浏览器' : '仅在此浏览器保存';
}

const library = await openLibrary(message => {
  saveError = message;
  renderSaveStatus();
});
const state = library.state;
const activeEssay = () => state.essays.find(doc => doc.id === state.activeId);
const source = id => state.essays.find(doc => doc.id === id);
const cardsFor = doc => state.cards.filter(card => card.essayId === doc.id);

for (const [key, choices] of Object.entries({ scene: scenes, level: levels })) {
  const select = $('#' + key);
  for (const [value, label] of Object.entries(choices)) select.add(new Option(label, value));
  select.addEventListener('change', () => {
    current[key] = select.value;
    library.save();
    if (current.review || pending?.doc === current) notify('设置将在下次批改时生效');
  });
}

let selection;
editor.addEventListener('beforeinput', event => {
  selection = { start: editor.selectionStart, end: editor.selectionEnd, type: event.inputType };
});

function renderMirror() {
  const text = $('#mirrorText');
  text.replaceChildren();
  let offset = 0;
  if (current.review && !current.review.readOnly) {
    for (const issue of current.review.issues) {
      if (issue.handled) continue;
      const mark = document.createElement('span');
      mark.className = 'review-mark ' + issue.severity;
      mark.textContent = issue.quote;
      text.append(current.text.slice(offset, issue.start), mark);
      offset = issue.end;
    }
  }
  text.append(current.text.slice(offset));
  mirror.scrollTop = editor.scrollTop;
}

function renderStats(submitting = false) {
  const count = wordCount(current.text);
  $('#wordCount').textContent = count;
  const code = inputError(current.text);
  const invalid = code && (code !== 'empty' || submitting || current.text.trim());
  $('#inputError').textContent = invalid ? errors[code] : '';
  $('#counter').classList.toggle('error', Boolean(invalid));
  editor.setAttribute('aria-invalid', String(Boolean(invalid)));
  $('#copyDraft').disabled = !current.text;
  $('#openExport').disabled = !current.text.trim() && !current.review;
  $('#clearDraft').disabled = !current.text && !current.review && !cardsFor(current).length;
  return code;
}

function renderDraft() {
  $('#documentType').textContent = essayTitle(current);
  renderStats();
  renderMirror();
  renderReview();
}

function updateText(range) {
  if (current.text === editor.value) return;
  editText(current, editor.value, range);
  if (!current.text.trim() && pending?.doc === current) pending.discarded = true;
  if (current !== example) library.save();
  renderDraft();
}

let completion = '';

function showCompletion(suffix = '') {
  completion = suffix;
  $('#ghostText').textContent = suffix;
  $('#suggestionBar').hidden = !suffix;
  $('#barText').textContent = suffix ? current.text.match(/[A-Za-z'-]+$/)[0] + suffix : '';
  mirror.scrollTop = editor.scrollTop;
}

function atEnd() {
  return editor.selectionStart === current.text.length && editor.selectionEnd === current.text.length;
}

function acceptCompletion() {
  if (!completion || !atEnd()) return showCompletion();
  const start = current.text.length;
  editor.setRangeText(completion, start, start, 'end');
  showCompletion();
  updateText({ start, end: start });
  editor.focus();
}

editor.addEventListener('input', event => {
  updateText(selection);
  selection = undefined;
  showCompletion(!event.isComposing && atEnd() ? getWordSuggestion(current.text.slice(-128)) : '');
});
editor.addEventListener('scroll', () => { mirror.scrollTop = editor.scrollTop; });
editor.addEventListener('selectionchange', () => {
  if (!atEnd()) showCompletion();
});
editor.addEventListener('keydown', event => {
  if (event.isComposing || !completion) return;
  if (event.key === 'Tab' && !event.shiftKey && atEnd()) {
    event.preventDefault();
    acceptCompletion();
  } else if (event.key === 'Escape' || event.key === 'Tab' || event.key.startsWith('Arrow')) {
    showCompletion();
  }
});
$('#suggestionBar').addEventListener('click', acceptCompletion);

const severityLabels = { error: '明确错误', suggestion: '可选表达' };

function feedbackElement(issue) {
  const item = $('#issueTemplate').content.firstElementChild.cloneNode(true);
  item.classList.add(issue.severity);
  item.querySelector('h3').textContent = severityLabels[issue.severity]
    + (issue.handled ? ' · ' + issue.handled : '');
  item.querySelector('del').textContent = issue.quote;
  item.querySelector('ins').textContent = issue.replacement;
  item.querySelector('p').textContent = issue.message;
  return item;
}

function savedCard(issue) {
  return state.cards.find(card => card.essayId === current.id
    && card.reviewId === current.review.id && card.sourceStart === issue.sourceStart);
}

function issueElement(issue, preview = false) {
  const item = feedbackElement(issue);
  const bookmark = item.querySelector('.bookmark');
  if (preview || current === example) bookmark.remove();
  else {
    const label = () => {
      const saved = Boolean(savedCard(issue));
      bookmark.textContent = saved ? '已收藏' : '收藏';
      bookmark.setAttribute('aria-pressed', String(saved));
      bookmark.title = saved ? '从错题本移除' : '收藏到错题本';
    };
    label();
    bookmark.addEventListener('click', () => {
      const previous = savedCard(issue);
      if (previous) state.cards.splice(state.cards.indexOf(previous), 1);
      else {
        const { quote, replacement, message, severity, sourceStart } = issue;
        state.cards.unshift({
          id: crypto.randomUUID(), essayId: current.id, reviewId: current.review.id,
          sourceStart, quote, replacement, message, severity, mastered: false
        });
      }
      library.save();
      label();
      notify(previous ? '已从错题本移除' : '已加入错题本');
    });
  }
  if (preview || current.review.readOnly || issue.handled) {
    item.querySelector('.issue-actions').remove();
  } else {
    for (const action of ['apply', 'edit', 'skip']) {
      item.querySelector('.issue-' + action).addEventListener('click', () => handleIssue(issue, action));
    }
  }
  return item;
}

function handleIssue(issue, action) {
  const index = current.review.issues.filter(item => !item.handled).indexOf(issue);
  if (index < 0 || editor.value !== current.text
    || editor.value.slice(issue.start, issue.end) !== issue.quote) {
    notify('原文已变动，请手动核对。');
    return;
  }
  showCompletion();
  if (action === 'edit') {
    editor.focus();
    editor.setSelectionRange(issue.start, issue.end);
    const mark = mirror.querySelectorAll('.review-mark')[index];
    editor.scrollTop = mark.offsetTop - editor.clientHeight / 3;
    return;
  }
  if (!decide(current, issue, action)) return notify('原文已变动，请手动核对。');
  syncEditor();
  const remaining = document.querySelectorAll('#issueList .issue-apply');
  (remaining[index] || remaining[index - 1] || $('#undo')).focus();
  notify(action === 'apply' ? '已采纳' : '已跳过');
}

function syncEditor() {
  const top = editor.scrollTop;
  editor.value = current.text;
  editor.scrollTop = top;
  selection = undefined;
  showCompletion();
  if (current !== example) library.save();
  renderDraft();
}

$('#undo').addEventListener('click', () => {
  if (editor.value !== current.text || !undo(current)) return notify('正文有变化，无法撤销。');
  syncEditor();
  goToReview();
  notify('已撤销上一步');
});

function reviewStatus(doc) {
  const { review, note } = doc;
  if (pending?.doc === doc && !pending.discarded) return '正在批改提交的版本…';
  if (note) return note + (review ? ' 下面保留上次成功的反馈。' : '');
  if (!review) return '尚未批改。提交后会在原文标出最多 ' + MAX_ISSUES + ' 处，并用中文解释修改理由。';
  if (review.readOnly) return '提交后正文有改动。当前稿尚未批改，上次反馈仅供对照。';
  const count = review.issues.filter(issue => !issue.handled).length;
  if (count) return '还有 ' + count + ' 处待处理。你可以逐条决定怎么改。';
  return review.issues.length ? '已处理全部建议。检查一下改好的作文，就可以复制全文了。'
    : '本次批改没有发现明显问题。';
}

function renderReview() {
  const { review, note } = current;
  const issues = review?.issues || [];
  const open = issues.filter(issue => !issue.handled);
  const handled = issues.filter(issue => issue.handled);
  const status = $('#reviewStatus');
  status.classList.toggle('error', Boolean(note));
  const message = reviewStatus(current);
  if (status.textContent !== message) status.textContent = message;
  $('#issueList').replaceChildren(...open.map(issue => issueElement(issue)));
  $('#processedList').replaceChildren(...handled.map(issue => issueElement(issue)));
  $('#processed').hidden = !handled.length;
  $('#processedLabel').textContent = '已处理 ' + handled.length + ' 处';
  $('#copyReview').hidden = !issues.length;
  $('#compare').hidden = !review;
  $('#undo').hidden = !canUndo(current);
  $('#preview').hidden = Boolean(review || pending?.doc === current);
}

function goToReview() {
  $('#reviewTitle').focus({ preventScroll: true });
  $('.coach-panel').scrollIntoView({ block: 'start' });
  const action = $('#issueList .issue-apply');
  if (action && action.getBoundingClientRect().bottom > window.innerHeight) {
    action.scrollIntoView({ block: 'center' });
  }
}

function showDocument(next) {
  current = next;
  const personal = current !== example;
  showCompletion();
  selection = undefined;
  editor.value = next.text;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  $('#documentType').lang = personal ? 'zh-CN' : 'en';
  $('#exampleButton').textContent = personal ? '试试示例' : '返回我的作文';
  $('#submission').hidden = !personal;
  $('#preferences').hidden = !personal;
  $('#scene').value = next.scene || 'general';
  $('#level').value = next.level || 'intermediate';
  $('#openExport').hidden = !personal;
  $('#learning').hidden = !personal;
  $('#clearDraft').hidden = !personal;
  $('#resetExample').hidden = personal;
  $('#exampleFooter').hidden = personal;
  $('#processed').open = false;
  renderSaveStatus();
  renderDraft();
}

function switchDocument() {
  if (current === example) {
    const url = new URL(location.href);
    url.searchParams.delete('example');
    history.replaceState(null, '', url);
    showDocument(activeEssay());
    if (!quota) refreshStatus();
  } else showDocument(example);
  $('#documentType').focus();
}

$('#exampleButton').addEventListener('click', switchDocument);
$('#openExample').addEventListener('click', switchDocument);
$('#jumpToReview').addEventListener('click', goToReview);
$('#resetExample').addEventListener('click', () => {
  example = newExample();
  showDocument(example);
  $('#documentType').focus();
});

function button(text, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.addEventListener('click', onClick);
  return el;
}

function selectEssay(doc) {
  state.activeId = doc.id;
  library.save();
  $('#library').close();
  showDocument(doc);
  editor.focus();
}

async function commitRemoval(next) {
  // Only leave the old essay once the deletion has been verified on disk.
  if (document.body.inert) return;
  document.body.inert = true;
  $('#library').inert = true;
  const saved = await library.save(next);
  $('#library').inert = false;
  document.body.inert = false;
  $('#library').close();
  if (!saved) {
    window.alert('未能确认删除结果。' + saveError);
    return;
  }
  showDocument(activeEssay());
  editor.focus();
}

function removeEssay(doc, clear) {
  const count = cardsFor(doc).length;
  const verb = clear ? '清空' : '删除';
  if (!window.confirm('确定' + verb + '「' + essayTitle(doc) + '」吗？原稿、改稿、批改反馈和关联的 '
    + count + ' 条错题都会移除，无法恢复。')) return;
  const cards = state.cards.filter(card => card.essayId !== doc.id);
  const essays = recentEssays().filter(item => item !== doc);
  // A new identity prevents a pending review from recreating deleted work.
  if (clear || !essays.length) essays.unshift(newEssay());
  const activeId = doc === current ? essays[0].id : current.id;
  commitRemoval({ ...state, activeId, cards, essays });
}

function recentEssays() {
  return [...state.essays].sort((a, b) => b.updatedAt - a.updatedAt);
}

function progress(doc) {
  if (pending?.doc === doc && !pending.discarded) return '批改中';
  if (doc.note) return '批改未成功';
  if (!doc.review) return '尚未批改';
  if (doc.review.readOnly) return '仅供对照';
  const count = doc.review.issues.filter(issue => !issue.handled).length;
  if (count) return count + ' 处待处理';
  return doc.review.issues.length ? '已处理' : '已批改';
}

function renderLibrary() {
  $('#essays').replaceChildren(...recentEssays().map(doc => {
    const row = document.createElement('div');
    row.className = 'essay-row';
    const open = button(essayTitle(doc), () => selectEssay(doc));
    if (doc === current) open.setAttribute('aria-current', 'true');
    const meta = document.createElement('span');
    const time = new Date(doc.updatedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
    meta.textContent = (doc === current ? '当前 · ' : '') + time + ' · ' + progress(doc);
    open.append(meta);
    const rename = button('改名', () => {
      const name = window.prompt('作文标题（最多 48 个字，留空则用正文开头）', essayTitle(doc));
      if (name === null) return;
      doc.title = Array.from(name.trim()).slice(0, 48).join('');
      doc.updatedAt = Date.now();
      library.save();
      renderLibrary();
      $('#essays button').focus();
      if (doc === current) $('#documentType').textContent = essayTitle(doc);
    });
    const remove = button('删除', () => removeEssay(doc, false));
    remove.className = 'danger';
    row.append(open, rename, remove);
    return row;
  }));
}

$('#openLibrary').addEventListener('click', () => {
  $('#backupStatus').textContent = '';
  renderLibrary();
  $('#library').showModal();
});
$('#newEssay').addEventListener('click', () => {
  const doc = newEssay();
  state.essays.unshift(doc);
  selectEssay(doc);
});
$('#clearDraft').addEventListener('click', () => removeEssay(current, true));
$('#erase').addEventListener('click', () => {
  if (!window.confirm('清除这个浏览器里的全部作文、原稿、改稿、反馈和错题？清除后无法恢复，批改额度不会重置。')) return;
  commitRemoval(newLibrary());
});

setupBackup({ library, notify, onImported: renderLibrary });
const refreshPractice = setupPractice({ library, notify, renderCards });
setupExport(() => current);
$('#openExport').addEventListener('click', () => {
  $('#exportWord').disabled = $('#exportMarkdown').disabled = $('#printEssay').disabled = !current.text.trim();
  $('#printReport').disabled = !current.review;
  $('#exportOptions').showModal();
});

function renderCards() {
  const count = state.cards.filter(card => !card.mastered).length;
  $('#cardSummary').textContent = state.cards.length
    ? '共 ' + state.cards.length + ' 条，' + count + ' 条待复习。'
    : '批改后，点建议旁的「收藏」，就能在这里复习原句、改法和原因。';
  $('#cards').replaceChildren(...state.cards.map((card, i) => {
    const item = feedbackElement(card);
    item.querySelector('.bookmark').remove();
    const origin = document.createElement('p');
    origin.textContent = '来自「' + essayTitle(source(card.essayId)) + '」';
    const mastered = button(card.mastered ? '已掌握' : '标记已掌握', () => {
      card.mastered = !card.mastered;
      delete card.stage;
      delete card.dueAt;
      library.save();
      renderCards();
      $('#cards').children[i].querySelector('button').focus();
    });
    mastered.setAttribute('aria-pressed', String(card.mastered));
    const remove = button('移除', () => {
      state.cards.splice(i, 1);
      library.save();
      renderCards();
      ($('#cards').children[i]?.querySelector('button') || $('#cardsTitle')).focus();
    });
    item.querySelector('.issue-actions').replaceChildren(mastered, remove);
    item.querySelector('p').after(origin);
    return item;
  }));
  refreshPractice();
}

$('#openCards').addEventListener('click', () => {
  renderCards();
  $('#notebook').showModal();
});
$('#notebook').addEventListener('close', renderReview);
for (const close of document.querySelectorAll('[data-close]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

// Match words in order so repeated phrases are compared in context. Limit work
// for unusually large local edits (the personal editor itself has no size cap).
function compareDrafts(before, after) {
  const left = $('#original');
  const right = $('#revised');
  left.textContent = before;
  right.textContent = after;
  if (before === after) return '两份正文相同。';
  if (before.length + after.length > 30000) return '改动较长，请直接对照两份正文。';
  const tokenize = text => text.match(/[\p{L}\p{N}’']+|\s+|./gu) || [];
  const a = tokenize(before);
  const b = tokenize(after);
  if ((a.length + 1) * (b.length + 1) > 4000000) return '改动较长，请直接对照两份正文。';
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? 1 + lengths[i + 1][j + 1]
        : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  left.replaceChildren();
  right.replaceChildren();
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      left.append(a[i++]);
      right.append(b[j++]);
      continue;
    }
    const remove = j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1]);
    const mark = document.createElement(remove ? 'del' : 'ins');
    mark.textContent = remove ? a[i++] : b[j++];
    (remove ? left : right).append(mark);
  }
  return '原稿标出删去的内容，当前稿标出新增的内容。';
}

$('#compare').addEventListener('click', () => {
  $('#compareSummary').textContent = compareDrafts(current.review.original, current.text);
  $('#comparison').showModal();
});

async function copy(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    notify(success);
  } catch {
    if (text === current.text) {
      editor.focus();
      editor.select();
      notify('无法访问剪贴板，已选中全文，请手动复制。');
    } else {
      notify('无法访问剪贴板，请选中建议后手动复制。');
    }
  }
}

function formatReview(issues) {
  return issues.map(issue =>
    [severityLabels[issue.severity], issue.quote, issue.replacement, issue.message].join('\n')
  ).join('\n\n');
}

$('#copyDraft').addEventListener('click', () => copy(current.text, '已复制全文'));
$('#copyReview').addEventListener('click', () => copy(formatReview(current.review.issues), '已复制批改建议'));
$('#themeButton').addEventListener('click', event => {
  const dark = document.body.classList.toggle('dark');
  event.currentTarget.setAttribute('aria-pressed', String(dark));
});

const errors = {
  empty: '请先写下或粘贴一段英文。',
  too_large: `正文超过 ${MAX_BYTES} 字节，请缩短后再提交。`,
  too_long: `每篇最多 ${MAX_WORDS} 个英文单词，请缩短后再提交。`,
  invalid: '无法提交，请检查浏览器是否允许本站使用 Cookie，再刷新额度。',
  paused: '在线批改暂时关闭。你仍可编辑、复制或试用示例。',
  browser_limit: '本浏览器今天的免费批改次数已用完。',
  site_limit: '全站今天的免费批改次数已用完。',
  budget_limit: '全站本月的免费批改额度已用完。',
  busy: '本浏览器已有一篇作文正在批改，请稍后再试。',
  slow_down: '提交过于频繁，请稍后再试。',
  timeout: '批改超时，请稍后再试。',
  unavailable: '暂时无法完成批改，请稍后再试。',
  invalid_result: '批改结果不完整或无法核对原文，请稍后再试。'
};

function readQuota(data) {
  if (typeof data?.enabled !== 'boolean' || ![0, 1].includes(data.remaining)
    || !Number.isInteger(data.siteRemaining) || data.siteRemaining < 0 || data.siteRemaining > DAILY_CALLS
    || typeof data.resetAt !== 'string' || !Number.isFinite(Date.parse(data.resetAt))) return null;
  const { enabled, remaining, siteRemaining, resetAt, budgetResetAt } = data;
  if (budgetResetAt != null
    && (typeof budgetResetAt !== 'string' || !Number.isFinite(Date.parse(budgetResetAt)))) return null;
  if (data.code === 'budget_limit' && !budgetResetAt) return null;
  return { enabled, remaining, siteRemaining, resetAt, budgetResetAt };
}

function canReview() {
  return navigator.onLine && quota?.enabled && !quota.budgetResetAt && quota.remaining > 0 && quota.siteRemaining > 0
    && Date.parse(quota.resetAt) > Date.now();
}

let resetTimer;
function renderQuota() {
  clearTimeout(resetTimer);
  const allowed = canReview();
  let summary;
  if (!navigator.onLine) summary = '离线中。可以继续写作和复习，联网后再批改。';
  else if (checking) summary = '正在查询今日额度…';
  else if (pending) summary = '正在批改提交的版本…';
  else if (!quota) summary = '未能确认剩余额度，请刷新额度。';
  else if (!quota.enabled && !quota.budgetResetAt) summary = errors.paused;
  else {
    const monthly = Boolean(quota.budgetResetAt);
    const reset = new Date(quota.budgetResetAt || quota.resetAt);
    const delay = reset.getTime() - Date.now();
    if (delay <= 0) {
      summary = monthly ? '已到月额度恢复时间，请刷新额度。' : '已到每日重置时间，请刷新额度。';
    } else if (!allowed) {
      const time = reset.toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai', year: monthly ? 'numeric' : undefined, month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      });
      const reason = monthly ? errors.budget_limit : !quota.remaining ? errors.browser_limit : errors.site_limit;
      summary = `${reason}北京时间 ${time} 恢复。`;
    }
    // A month can exceed the timer limit. Repaint locally, never poll the service.
    if (delay > 0) resetTimer = setTimeout(renderQuota, Math.min(delay + 50, 86400000));
  }
  if (summary) {
    $('#quota').textContent = summary;
  } else {
    const browser = document.createElement('span');
    const site = document.createElement('span');
    browser.textContent = `本浏览器今日剩 ${quota.remaining} / 1 篇`;
    site.textContent = `全站剩 ${quota.siteRemaining} / ${DAILY_CALLS} 次`;
    $('#quota').replaceChildren(browser, site);
  }
  $('#refreshStatus').hidden = !navigator.onLine || Boolean(allowed) || checking || Boolean(pending);
  $('#reviewDraft').disabled = !allowed || checking || Boolean(pending);
  $('#reviewLabel').textContent = pending ? '批改中…' : '批改这篇';
}

async function request(path, options, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, {
      ...options, cache: 'no-store', redirect: 'error', signal: controller.signal
    });
    return { ok: response.ok, data: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}

async function refreshStatus() {
  if (checking || pending || current === example) return;
  if (!navigator.onLine) return renderQuota();
  checking = true;
  renderQuota();
  try {
    const { ok, data } = await request('/api/status', {}, 10000);
    quota = (ok || data?.budgetResetAt) ? readQuota(data) : null;
  } catch {
    quota = null;
  } finally {
    checking = false;
    renderQuota();
  }
}

async function reviewDraft(event) {
  if (event.detail > 1 || pending || checking || current === example) return;
  if (!canReview()) return renderQuota();
  if (renderStats(true)) {
    editor.focus();
    return;
  }
  const doc = current;
  const { text, version } = doc;
  const scene = $('#scene').value;
  const level = $('#level').value;
  const resetAt = quota.resetAt;
  pending = { doc };
  showCompletion();
  renderQuota();
  renderReview();
  try {
    const { ok, data } = await request('/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, scene, level })
    }, 42000);
    const responseQuota = readQuota(data);
    // A review crossing midnight needs a fresh cookie before the next submission.
    const crossedDay = responseQuota?.resetAt !== resetAt;
    quota = crossedDay && !responseQuota?.budgetResetAt ? null : responseQuota;
    if (pending.discarded || !state.essays.includes(doc)) return;
    if (!ok || data?.code) {
      const code = responseQuota?.budgetResetAt ? 'budget_limit' : data?.code;
      doc.note = ['budget_limit', 'site_limit', 'browser_limit', 'paused'].includes(code)
        ? '上次提交时额度不足或批改已暂停，请查看当前额度。'
        : Object.hasOwn(errors, code) ? errors[code] : errors.unavailable;
    } else if (!responseQuota || !receiveReview(doc, text, version, data.issues)) {
      doc.note = errors.invalid_result;
    }
  } catch {
    quota = null;
    if (!pending.discarded && state.essays.includes(doc)) doc.note = '未收到完整的批改结果，请检查网络并刷新额度。';
  } finally {
    const keep = !pending.discarded && state.essays.includes(doc);
    pending = null;
    renderQuota();
    if (keep) library.save();
    if ($('#library').open) renderLibrary();
    if (current === doc) {
      renderMirror();
      renderReview();
      if (keep && version === doc.version && !document.querySelector('dialog[open]')
        && [document.body, $('#reviewDraft')].includes(document.activeElement)) goToReview();
    }
  }
}

$('#refreshStatus').addEventListener('click', refreshStatus);
window.addEventListener('offline', () => {
  quota = null;
  renderQuota();
});
window.addEventListener('online', refreshStatus);
$('#reviewDraft').addEventListener('click', reviewDraft);
$('#wordLimit').textContent = MAX_WORDS;
$('#counter').title = '每篇最多 ' + MAX_WORDS + ' 个英文单词，且不超过 ' + MAX_BYTES + ' 字节。';
$('#previewIssue').append(issueElement(example.review.issues[0], true));
showDocument(new URL(location.href).searchParams.get('example') === '1' ? example : activeEssay());
editor.disabled = false;
refreshStatus();

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch(() => notify('本次无法启用离线访问，联网使用不受影响。'));
}
