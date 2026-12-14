import { getWordSuggestion } from './completion.js';
import { DAILY_CALLS, MAX_BYTES, MAX_ISSUES, MAX_WORDS, inputError, wordCount } from './limits.js';
import { newEssay, newLibrary, essayTitle } from './essay.js';
import { openLibrary } from './library.js?v=1.3';
import { receiveReview, editText, decide, undo, canUndo } from './actions.js';
import { levels, scenes } from './scenes.js';
import { cardStatus } from './schedule.js';

const $ = selector => document.querySelector(selector);
const editor = $('#editor');
const mirror = $('#editorMirror');
const preview = {
  severity: 'error',
  quote: "I didn't wrote down the time.",
  replacement: "I didn't write down the time.",
  message: "助动词“didn't”后应使用动词原形“write”。"
};

let example;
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

// A second click can supersede an import. Never open a stale dialog over another draft.
let intent = 0;
const modules = new Map();
const styles = new Map();

function loadStyle(name) {
  if (!styles.has(name)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = name + '.css?v=1.3';
    styles.set(name, new Promise((resolve, reject) => {
      link.onload = () => resolve();
      link.onerror = () => {
        styles.delete(name);
        link.remove();
        reject(new Error('stylesheet'));
      };
    }));
    document.head.append(link);
  }
  return styles.get(name);
}

function load(name) {
  if (!modules.get(name)) {
    // Retry a failed request with a fresh URL, then reuse the successful module.
    const retry = modules.has(name) ? '?retry=' + Date.now() : '';
    modules.set(name, import('./' + name + '.js' + retry).catch(error => {
      modules.set(name, null);
      throw error;
    }));
  }
  return modules.get(name);
}

async function openFeature(name, show, style) {
  const request = ++intent;
  try {
    const [feature] = await Promise.all([load(name), style && loadStyle(style)]);
    if (request === intent && !document.querySelector('dialog[open]')) show(feature);
  } catch {
    if (request === intent) notify('暂时无法打开，请检查网络后重试。仍可继续写作。');
  }
}

let dueTimer;
let refreshNotebook;

function updateCount() {
  clearTimeout(dueTimer);
  const now = Date.now();
  let due = 0;
  let next = Infinity;
  for (const card of state.cards) {
    const status = cardStatus(card, now);
    if (status === 'due') due++;
    if (status === 'scheduled') next = Math.min(next, card.dueAt);
  }
  const count = $('#dueCount');
  count.textContent = due;
  count.setAttribute('aria-label', '现在可练 ' + due + ' 条');
  $('#openCards').title = '现在可练 ' + due + ' 条';
  if (Number.isFinite(next)) dueTimer = setTimeout(refreshDue, Math.min(next - now + 30, 86400000));
}

function refreshDue() {
  updateCount();
  if ($('#notebook').open) refreshNotebook?.();
}

window.addEventListener('pageshow', refreshDue);
window.addEventListener('focus', refreshDue);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshDue();
});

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
  $('#clearDraft').disabled = !current.text && !current.review && !state.cards.some(card => card.essayId === current.id);
  return code;
}

function renderDraft(typing = false) {
  $('#documentType').textContent = essayTitle(current);
  renderStats();
  renderMirror();
  renderReview(typing);
}

function updateText(range) {
  if (current.text === editor.value) return;
  intent++;
  editText(current, editor.value, range);
  if (!current.text.trim() && pending?.doc === current) pending.discarded = true;
  if (current !== example) library.saveEdit(current);
  renderDraft(true);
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
      updateCount();
      notify(previous ? '已从错题本移除' : '已加入错题本');
    });
  }
  if (!preview && current !== example) {
    const feedback = document.createElement('button');
    feedback.type = 'button';
    feedback.className = 'flag-issue';
    feedback.textContent = '这条建议有问题？';
    feedback.setAttribute('aria-haspopup', 'dialog');
    feedback.addEventListener('click', () => openFeature('feedback', m => m.openFeedback(), 'feedback'));
    item.append(feedback);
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
  const next = remaining[index] || remaining[index - 1];
  (next || (!$('#exampleNext').hidden ? $('#trySentence') : $('#undo'))).focus();
  if (action === 'apply') {
    const status = $('#reviewStatus');
    status.classList.remove('accepted');
    requestAnimationFrame(() => status.classList.add('accepted'));
  }
  notify(action === 'apply' ? '已采纳' : '已跳过');
}

function syncEditor() {
  intent++;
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
  if (count) {
    const errors = review.issues.filter(issue => !issue.handled && issue.severity === 'error').length;
    const parts = [];
    if (errors) parts.push(errors + ' 处明确错误');
    if (count > errors) parts.push((count - errors) + ' 处可选表达');
    return parts.join('，') + '。逐条看看怎么改。';
  }
  if (doc === example) return '两处建议都看完了。试试把刚学的规则用在新句子里。';
  return review.issues.length ? '已处理 ' + review.issues.length + ' 处建议。对照原稿，再复制全文。'
    : '本次批改没有发现明显问题。';
}

let renderedIssues;
function renderReview(typing = false) {
  const { review, note } = current;
  const issues = review?.issues || [];

  const status = $('#reviewStatus');
  status.classList.toggle('error', Boolean(note));
  const message = reviewStatus(current);
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle('pending', pending?.doc === current && !pending.discarded);
  $('#undo').hidden = !canUndo(current);
  // Typing can move offsets without changing any visible advice or bookmark.
  const signature = [review?.readOnly, ...issues.map(issue => issue.handled)].join('|');
  if (typing && signature === renderedIssues) return;
  renderedIssues = signature;
  const open = issues.filter(issue => !issue.handled);
  const handled = issues.filter(issue => issue.handled);
  if (open.length && !typing) clearTrial();
  $('#exampleNext').hidden = current !== example || open.length > 0 || $('#trial').hasChildNodes();
  $('#issueList').replaceChildren(...open.map(issue => issueElement(issue)));
  $('#processedList').replaceChildren(...handled.map(issue => issueElement(issue)));
  $('#processed').hidden = !handled.length;
  $('#processedLabel').textContent = '已处理 ' + handled.length + ' 处';
  $('#copyReview').hidden = !issues.length;
  $('#compare').hidden = !review;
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
  intent++;
  clearTrial();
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
  $('#returnDraft').textContent = activeEssay().text.trim() ? '继续我的草稿' : '写自己的作文';
  $('#processed').open = false;
  renderSaveStatus();
  renderDraft();
}

function clearTrial() {
  $('#trial').replaceChildren();
  $('#trial').hidden = true;
}

function resetExample() {
  const url = new URL(location.href);
  url.searchParams.delete('practice');
  history.replaceState(null, '', url);
  openExample(false, true);
}

function startTrial() {
  openFeature('trial', ({ showTrial }) => {
    $('#toast').textContent = '';
    $('#exampleNext').hidden = true;
    showTrial({
      root: $('#trial'), onReturn: returnToDraft, onReset: resetExample,
      returnLabel: $('#returnDraft').textContent
    });
  }, 'prompts');
}

function openExample(practice = false, reset = false) {
  return openFeature('example', ({ newExample }) => {
    if (!example || reset) example = newExample(preview);
    if (practice) {
      const [error, suggestion] = example.review.issues;
      decide(example, error, 'apply');
      decide(example, suggestion, 'skip');
    }
    showDocument(example);
    if (practice) startTrial();
    else $('#documentType').focus();
  });
}

function returnToDraft() {
  const url = new URL(location.href);
  url.searchParams.delete('example');
  url.searchParams.delete('practice');
  history.replaceState(null, '', url);
  showDocument(activeEssay());
  if (!quota) refreshStatus();
  editor.focus();
}

$('#exampleButton').addEventListener('click', () => current === example ? returnToDraft() : openExample());
$('#openExample').addEventListener('click', () => openExample());
$('#jumpToReview').addEventListener('click', goToReview);
$('#resetExample').addEventListener('click', resetExample);
$('#trySentence').addEventListener('click', startTrial);
$('#returnDraft').addEventListener('click', returnToDraft);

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
    window.alert(saveError || '未能确认删除结果，请先复制需要的内容，再刷新核对。');
    return;
  }
  updateCount();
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

let renderLibrary;
let backupReady = false;

$('#openLibrary').addEventListener('click', () => openFeature('documents', ({ setupDocuments }) => {
  renderLibrary ??= setupDocuments({
    library, current: () => current, progress, selectEssay, removeEssay
  });
  $('#backupStatus').textContent = '';
  renderLibrary();
  $('#library').showModal();
  if (backupReady) return;
  const controls = [$('#importLibrary'), $('#exportLibrary')];
  for (const button of controls) button.disabled = true;
  load('backup').then(({ setupBackup }) => {
    if (backupReady) return;
    setupBackup({ library, notify, onImported() {
      updateCount();
      if ($('#library').open) renderLibrary();
      renderReview();
    } });
    backupReady = true;
    for (const button of controls) button.disabled = false;
  }).catch(() => {
    $('#backupStatus').textContent = '备份功能未加载，请联网后重新打开「我的作文」。';
  });
}));

function createEssay(title = '') {
  const doc = newEssay();
  if (title) {
    doc.title = title;
    doc.scene = current.scene;
    doc.level = current.level;
  }
  state.essays.unshift(doc);
  selectEssay(doc);
}

$('#newEssay').addEventListener('click', () => createEssay());
$('#openChallenge').addEventListener('click', () => openFeature('challenge', ({ openChallenge }) => {
  openChallenge({ onStart: createEssay, level: current.level || 'intermediate' });
}, 'prompts'));
$('#clearDraft').addEventListener('click', () => removeEssay(current, true));
$('#erase').addEventListener('click', () => {
  if (!window.confirm('清除这个浏览器里的全部作文、原稿、改稿、反馈和错题？清除后无法恢复，批改额度不会重置。')) return;
  commitRemoval(newLibrary());
});

let exportReady = false;
$('#openExport').addEventListener('click', () => openFeature('export', ({ setupExport }) => {
  if (!exportReady) setupExport(() => current);
  exportReady = true;
  $('#exportWord').disabled = $('#exportMarkdown').disabled = $('#printEssay').disabled = !current.text.trim();
  $('#printReport').disabled = !current.review;
  $('#exportOptions').showModal();
}));

function openCards() {
  openFeature('notebook', ({ openNotebook }) => {
    refreshNotebook = openNotebook({ library, notify, feedbackElement, onChange: updateCount });
  }, 'practice');
}

$('#openCards').addEventListener('click', openCards);
$('#notebook').addEventListener('close', () => {
  if ($('#notebook').open) return;
  refreshNotebook = undefined;
  renderReview();
});
$('#openReport').addEventListener('click', () => openFeature('report', ({ openReport }) => {
  openReport({ state, onPractice: openCards, onExample: () => openExample() });
}, 'practice'));

for (const close of document.querySelectorAll('[data-close]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

$('#compare').addEventListener('click', () => openFeature('diff', ({ compareText }) => {
  $('#compareSummary').textContent = compareText(current.review.original, current.text, $('#original'), $('#revised'));
  $('#comparison').showModal();
}));
$('#comparison').addEventListener('close', () => {
  if ($('#comparison').open) return;
  $('#original').replaceChildren();
  $('#revised').replaceChildren();
  $('#compareSummary').textContent = '';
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
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let theme;
try { theme = localStorage.getItem('swash-theme'); } catch { /* Use the system setting. */ }
function renderTheme() {
  const dark = theme === 'dark' || (theme !== 'light' && systemTheme.matches);
  document.body.classList.toggle('dark', dark);
  $('#themeButton').setAttribute('aria-pressed', String(dark));
}
renderTheme();
systemTheme.addEventListener('change', renderTheme);
$('#themeButton').addEventListener('click', () => {
  theme = document.body.classList.contains('dark') ? 'light' : 'dark';
  renderTheme();
  try { localStorage.setItem('swash-theme', theme); } catch { /* Session only. */ }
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
$('#previewIssue').append(issueElement(preview, true));
updateCount();
const params = new URL(location.href).searchParams;
if (params.get('example') === '1') {
  await openExample(params.get('practice') === '1');
  if (!current) {
    returnToDraft();
    $('#exampleButton').textContent = '示例未加载，重试';
    notify('示例加载失败，当前是你的作文。可在顶栏重试。');
  }
} else showDocument(activeEssay());
editor.disabled = false;
refreshStatus();

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch(() => {
      if (!$('#toast').textContent) notify('本次无法启用离线访问，联网使用不受影响。');
    });
}
