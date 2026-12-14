import { getWordSuggestion } from './completion.js';
import { DAILY_CALLS, MAX_BYTES, MAX_ISSUES, MAX_WORDS, inputError, wordCount } from './limits.js';

const $ = selector => document.querySelector(selector);
const editor = $('#editor');
const mirror = $('#editorMirror');
const draftKey = 'swash-draft';
const draft = { text: '', version: 0, lastClear: 0, issues: null, previousIssues: null, note: '' };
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
  return { text: exampleText, version: 0, issues, note: '' };
}

let example = newExample();
let current = draft;
let pending = false;
let quota = null;
let checking = false;
let toastTimer;

function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 2600);
}

// Preserve legacy metadata, including empty drafts. Never write during restoration.
let stored;
let metadata = {};
let dirty = false;
let saveError = '';

function restoreDraft() {
  try {
    stored = localStorage.getItem(draftKey);
    if (stored === null) return;
    const saved = JSON.parse(stored);
    if (typeof saved?.text !== 'string') throw new Error();
    metadata = saved;
    draft.text = saved.text.replace(/\r\n?/g, '\n');
  } catch {
    stored = undefined;
    saveError = '无法读取本机草稿。为保护旧稿，当前内容不会保存，请及时复制全文。';
  }
}

function renderSaveStatus() {
  const personal = current === draft;
  $('#saveError').textContent = personal ? saveError : '';
  $('#saveStatus').textContent = !personal ? '本地示例' : saveError ? '未保存'
    : draft.text ? '已保存在此浏览器' : '仅在此浏览器保存';
}

function warnBeforeLeaving(event) {
  if (saveDraft()) return;
  event.preventDefault();
  event.returnValue = true;
}

function saveDraft() {
  if (!dirty) return true;
  try {
    // A second tab may have edited or cleared the old draft since this tab opened.
    if (stored !== undefined && stored === localStorage.getItem(draftKey)) {
      if (draft.text) {
        const next = JSON.stringify({ format: 'essay', ...metadata, text: draft.text });
        localStorage.setItem(draftKey, next);
        stored = next;
      } else {
        localStorage.removeItem(draftKey);
        stored = null;
        metadata = {};
      }
      dirty = false;
      saveError = '';
      window.removeEventListener('beforeunload', warnBeforeLeaving);
    } else if (stored !== undefined) {
      saveError = '其他页面已改动草稿。本页不会覆盖它，请先复制全文，再刷新页面。';
    }
  } catch {
    saveError = '浏览器无法保存更改，请在离开前复制全文。';
  }
  if (dirty) window.addEventListener('beforeunload', warnBeforeLeaving);
  renderSaveStatus();
  return !dirty;
}

window.addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveDraft();
});
window.addEventListener('storage', event => {
  if ((event.key === draftKey || event.key === null) && event.newValue !== stored) {
    saveError = '其他页面已改动草稿。本页不会覆盖它，请先复制需要的内容，再刷新页面。';
    renderSaveStatus();
  }
});

// Offsets refer to the exact UTF-16 string submitted. Never search for a matching
// phrase in a user's draft: two identical sentences can have different meanings.
function validIssues(text, issues) {
  if (!Array.isArray(issues) || issues.length > MAX_ISSUES) return false;
  if (!issues.every(issue => issue && Number.isInteger(issue.start) && Number.isInteger(issue.end)
    && issue.start >= 0 && issue.start < issue.end && issue.end <= text.length
    && text.slice(issue.start, issue.end) === issue.quote && issue.quote.trim()
    && typeof issue.replacement === 'string' && issue.replacement.trim()
    && issue.replacement.trim() !== issue.quote.trim()
    && typeof issue.message === 'string' && /\p{Script=Han}/u.test(issue.message)
    && ['error', 'suggestion'].includes(issue.severity))) return false;
  issues.sort((a, b) => a.start - b.start);
  return issues.every((issue, index) => index === 0 || issue.start >= issues[index - 1].end);
}

let selection;
editor.addEventListener('beforeinput', event => {
  selection = { start: editor.selectionStart, end: editor.selectionEnd, type: event.inputType };
});

function editedRange(before, after, range) {
  const delta = after.length - before.length;
  if (range && !range.type?.startsWith('history')) {
    let { start, end } = range;
    if (start === end && delta < 0 && range.type === 'deleteContentBackward') start += delta;
    if (start === end && delta < 0 && range.type === 'deleteContentForward') end -= delta;
    if (start >= 0 && end <= before.length && end + delta >= start
      && after.startsWith(before.slice(0, start)) && after.endsWith(before.slice(end))) {
      return { start, end };
    }
  }
  // Undo, autocorrect and some input methods have no reliable beforeinput range.
  // Treat all ambiguous overlapping prefix/suffix characters as changed.
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  let suffix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  while (suffix < limit && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  return {
    start: Math.min(prefix, limit - suffix),
    end: before.length - Math.min(suffix, limit - prefix)
  };
}

function adjustIssues(before, after, range, applying) {
  const { start, end } = editedRange(before, after, range);
  // Replacing the whole essay starts a new draft. Accepting a correction that
  // spans the entire essay, however, still counts as handling that suggestion.
  if (!applying && !wordCount(before.slice(0, start)) && !wordCount(before.slice(end))) {
    current.issues = null;
    return;
  }
  for (const issue of current.issues) {
    if (issue.handled || issue.end <= start) continue;
    if (issue.start >= end) {
      issue.start += after.length - before.length;
      issue.end += after.length - before.length;
      if (after.slice(issue.start, issue.end) === issue.quote) continue;
    }
    issue.handled = '原文已改';
  }
}

function renderMirror() {
  const text = $('#mirrorText');
  text.replaceChildren();
  let offset = 0;
  for (const issue of current.issues || []) {
    if (issue.handled) continue;
    const mark = document.createElement('span');
    mark.className = 'review-mark ' + issue.severity;
    mark.textContent = issue.quote;
    text.append(current.text.slice(offset, issue.start), mark);
    offset = issue.end;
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
  $('#clearDraft').disabled = !current.text && !stored;
  return code;
}

function forgetReview() {
  draft.lastClear = draft.version;
  draft.previousIssues = null;
  draft.issues = null;
  draft.note = '';
}

function updateText(range, applying = false) {
  const previous = current.text;
  current.text = editor.value;
  if (current.text === previous) return;
  current.version++;
  current.note = '';
  if (current.text && current.issues?.length) adjustIssues(previous, current.text, range, applying);
  else current.issues = null;
  if (current === draft) {
    if (!draft.text.trim()) forgetReview();
    dirty = true;
    saveDraft();
  }
  renderStats();
  renderMirror();
  renderReview();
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

function issueElement(issue, readOnly = false) {
  const item = $('#issueTemplate').content.firstElementChild.cloneNode(true);
  item.classList.add(issue.severity);
  item.querySelector('h3').textContent = severityLabels[issue.severity]
    + (issue.handled ? ' · ' + issue.handled : '');
  item.querySelector('del').textContent = issue.quote;
  item.querySelector('ins').textContent = issue.replacement;
  item.querySelector('p').textContent = issue.message;
  if (readOnly || issue.handled) {
    item.querySelector('.issue-actions').remove();
  } else {
    item.querySelector('.issue-apply').addEventListener('click', () => handleIssue(issue, 'apply'));
    item.querySelector('.issue-edit').addEventListener('click', () => handleIssue(issue, 'edit'));
    item.querySelector('.issue-skip').addEventListener('click', () => handleIssue(issue, 'skip'));
  }
  return item;
}

function handleIssue(issue, action) {
  const index = current.issues.filter(item => !item.handled).indexOf(issue);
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
  if (action === 'apply') {
    issue.handled = '已采纳';
    editor.setRangeText(issue.replacement, issue.start, issue.end, 'end');
    updateText(issue, true);
  } else {
    issue.handled = '已跳过';
    renderMirror();
    renderReview();
  }
  const remaining = document.querySelectorAll('#issueList .issue-apply');
  (remaining[index] || remaining[index - 1] || $('#reviewTitle')).focus();
  notify(issue.handled);
}

function renderReview() {
  const { issues, previousIssues, note } = current;
  const open = (issues || []).filter(issue => !issue.handled);
  const handled = (issues || []).filter(issue => issue.handled);
  const waiting = current === draft && pending;
  const status = $('#reviewStatus');
  status.classList.toggle('error', Boolean(note));
  let message;
  if (waiting) message = '正在批改提交的版本，请稍候。';
  else if (note === errors.budget_limit) message = note + '本次未扣个人次数。';
  else if (note) message = note;
  else if (open.length) message = `还有 ${open.length} 处待处理。你可以逐条决定怎么改。`;
  else if (handled.length) message = '已处理全部建议。检查一下改好的作文，就可以复制全文了。';
  else if (issues) message = '本次批改没有发现明显问题。';
  else if (previousIssues) message = '提交后正文已改动。当前版本尚未批改，上一版的反馈仅供参考。';
  else message = `尚未批改。提交后会在原文标出最多 ${MAX_ISSUES} 处，并用中文解释修改理由。`;
  if (message !== status.textContent) status.textContent = message;
  $('#issueList').replaceChildren(...open.map(issue => issueElement(issue)));
  $('#processedList').replaceChildren(...handled.map(issue => issueElement(issue)));
  $('#processed').hidden = !handled.length;
  $('#processedLabel').textContent = `已处理 ${handled.length} 处`;
  $('#copyReview').hidden = !issues?.length;
  $('#previousReview').hidden = !previousIssues;
  $('#previousList').replaceChildren(...(previousIssues || []).map(issue => issueElement(issue, true)));
  if (previousIssues?.length === 0) $('#previousList').textContent = '上一版未发现明显问题。';
  $('#preview').hidden = current === example || waiting || Boolean(issues || previousIssues);
}

function showDocument(next) {
  const personal = next === draft;
  current = next;
  showCompletion();
  selection = undefined;
  editor.value = next.text;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  $('#documentType').textContent = personal ? '我的英语作文' : 'My first chemistry experiment';
  $('#documentType').lang = personal ? 'zh-CN' : 'en';
  $('#exampleButton').textContent = personal ? '试试示例' : '返回我的作文';
  $('#submission').hidden = !personal;
  $('#clearDraft').hidden = !personal;
  $('#resetExample').hidden = personal;
  $('#exampleFooter').hidden = personal;
  $('#processed').open = false;
  renderSaveStatus();
  renderStats();
  renderMirror();
  renderReview();
}

function switchDocument() {
  saveDraft();
  showDocument(current === draft ? example : draft);
  $('#documentType').focus();
}

$('#exampleButton').addEventListener('click', switchDocument);
$('#openExample').addEventListener('click', switchDocument);
$('#jumpToReview').addEventListener('click', () => $('#reviewTitle').focus());
$('#resetExample').addEventListener('click', () => {
  example = newExample();
  showDocument(example);
});
$('#clearDraft').addEventListener('click', () => {
  if (current !== draft || !window.confirm('确定清空这篇作文和批改建议吗？清空后无法恢复。')) return;
  draft.text = '';
  draft.version++;
  forgetReview();
  dirty = true;
  saveDraft();
  showDocument(draft);
  editor.focus();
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
$('#copyReview').addEventListener('click', () => copy(formatReview(current.issues), '已复制批改建议'));
$('#copyPrevious').addEventListener('click', () => {
  const feedback = formatReview(current.previousIssues) || '上一版未发现明显问题。';
  copy('上一版批改反馈\n\n' + feedback, '已复制上一版反馈');
});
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
  return quota?.enabled && !quota.budgetResetAt && quota.remaining > 0 && quota.siteRemaining > 0
    && Date.parse(quota.resetAt) > Date.now();
}

let resetTimer;
function renderQuota() {
  clearTimeout(resetTimer);
  const allowed = canReview();
  let summary;
  if (checking) summary = '正在查询今日额度…';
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
  $('#refreshStatus').hidden = Boolean(allowed) || checking || pending;
  $('#reviewDraft').disabled = !allowed || checking || pending;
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
  if (checking || pending || current !== draft) return;
  checking = true;
  renderQuota();
  try {
    const { ok, data } = await request('/api/status', {}, 10000);
    quota = (ok || data?.budgetResetAt) ? readQuota(data) : null;
    if (quota && !quota.budgetResetAt && draft.note === errors.budget_limit) {
      draft.note = '';
      if (current === draft) renderReview();
    }
  } catch {
    quota = null;
  } finally {
    checking = false;
    renderQuota();
  }
}

async function reviewDraft(event) {
  if (event.detail > 1 || pending || checking || current !== draft) return;
  if (!canReview()) return renderQuota();
  if (renderStats(true)) {
    editor.focus();
    return;
  }
  const { text, version } = draft;
  const resetAt = quota.resetAt;
  pending = true;
  draft.note = '';
  showCompletion();
  renderQuota();
  renderReview();
  try {
    const { ok, data } = await request('/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text })
    }, 42000);
    const responseQuota = readQuota(data);
    // A review can cross UTC midnight. Keep its feedback, but request a new
    // browser cookie only when the learner explicitly refreshes the allowance.
    const crossedDay = responseQuota?.resetAt !== resetAt;
    quota = crossedDay && !responseQuota?.budgetResetAt ? null : responseQuota;
    // A clear discards even in-flight feedback, including after new text is typed.
    if (version < draft.lastClear) return;
    if (!ok || data?.code) {
      const code = responseQuota?.budgetResetAt ? 'budget_limit' : data?.code;
      draft.note = Object.hasOwn(errors, code) ? errors[code] : errors.unavailable;
    } else if (!responseQuota || !validIssues(text, data.issues)) {
      draft.note = errors.invalid_result;
    } else if (version !== draft.version) {
      draft.previousIssues = data.issues;
    } else {
      draft.previousIssues = null;
      draft.issues = data.issues;
    }
  } catch {
    quota = null;
    if (version === draft.version) draft.note = '未收到完整的批改结果，请检查网络并刷新额度。';
  } finally {
    pending = false;
    renderQuota();
    if (current === draft) {
      renderMirror();
      renderReview();
      if (version === draft.version && document.activeElement !== editor) $('#reviewTitle').focus();
    }
  }
}

$('#refreshStatus').addEventListener('click', refreshStatus);
$('#reviewDraft').addEventListener('click', reviewDraft);
$('#wordLimit').textContent = MAX_WORDS;
$('#counter').title = `每篇最多 ${MAX_WORDS} 个英文单词，且不超过 ${MAX_BYTES} 字节。`;
$('#previewIssue').append(issueElement(example.issues[0], true));
restoreDraft();
showDocument(draft);
editor.disabled = false;
refreshStatus();
