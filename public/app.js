import {
  MAX_BYTES, MAX_ISSUES, MAX_WORDS, PAID_BYTES, PAID_SINGLE, PAID_WORDS, creditsFor, inputError, wordCount
} from './limits.js';
import { newEssay, newLibrary, essayTitle } from './essay.js?v=1.4';
import { openLibrary } from './library.js?v=1.4.21';
import { receiveReview, editText, decide, undo, canUndo, canReopen, reopen } from './actions.js?v=1.4';
import { levels, sceneChoice, scenes } from './scenes.js';
import { cardStatus } from './schedule.js';
import {
  t, explain, locale, initLanguages, switchInterface, setExplanation, explanationLanguage,
  sceneLabel, sceneOrder, levelLabel, handledLabel, areaLabel
} from './i18n.js';

await initLanguages();

const $ = selector => document.querySelector(selector);
const editor = $('#editor');
const mirror = $('#editorMirror');
const preview = {
  severity: 'error',
  quote: "I didn't wrote down the time.",
  replacement: "I didn't write down the time.",
  get message() {
    return explain('didn’t 已经表示过去，后面的动词用原形 write，不用过去式 wrote。',
      '“Didn’t” already marks the past. Use the base form “write” after it, instead of “wrote”.');
  }
};

const testDraftText = `Yesterday morning, I wake up late because my alarm did not ring on time. I hurried to the bus stop, but the rain was falling very heavy and I forgot bringing my umbrella.

When I finally got on the bus, all the seats was already taken. Even though I arrived at the office ten minutes late, my coworker lent me a dry jacket and offered me a hot cup of coffee, which made the whole morning much better.`;

const narrowLayout = matchMedia('(max-width: 860px)');
let example;
let exampleReason;
let refreshTrial;
let current;
let pending;
let saveError = '';
let quota = null;
let checking = false;
let account = { open: false, email: null };
let billing;
let sync = null;
let toastTimer;
let activeSourceStart = null;
let reviewReadyState = null;
let renaming = false;
let renameDirty = false;
let renameInitial = '';

function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 2600);
}

function renderSaveStatus() {
  const personal = current !== example;
  $('#saveError').textContent = personal ? saveError : '';
  $('#saveStatus').textContent = !personal ? t('本地示例', 'Local sample') : saveError ? t('未保存', 'Not saved')
    : syncText() || (current?.text ? t('已保存在此浏览器', 'Saved in this browser') : t('仅在此浏览器保存', 'Saved here only'));
  $('#privacySync').hidden = !syncing();
}

const syncing = () => Boolean(sync?.on() && account.email);
function syncText() {
  if (!syncing()) return '';
  return {
    waiting: t('已保存，等待同步', 'Saved, waiting to sync'),
    syncing: t('正在同步…', 'Syncing…'),
    done: t('已同步', 'Synced'),
    offline: t('已保存，联网后同步', 'Saved, will sync when online'),
    full: t('已保存，云端已满', 'Saved here, cloud is full'),
    update: t('已保存，刷新页面后同步', 'Saved, reload to sync')
  }[sync.status().code] ?? '';
}

const library = await openLibrary(message => {
  saveError = message;
  renderSaveStatus();
});
const state = library.state;
const activeEssay = () => state.essays.find(doc => doc.id === state.activeId);

// A second click can supersede an import. Never open a stale dialog over another draft.
let intent = 0;
let languageChange;
const modules = new Map();
const styles = new Map();

function loadStyle(name) {
  if (!styles.has(name)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = name + (name === 'account' ? '.css?v=1.4.21' : '.css?v=1.4');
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
    const retry = modules.has(name) ? '&retry=' + Date.now() : '';
    const version = ['challenge', 'documents', 'export', 'backup', 'account', 'sync', 'billing'].includes(name) ? '1.4.21' : '1.4';
    modules.set(name, import('./' + name + '.js?v=' + version + retry).catch(error => {
      modules.set(name, null);
      throw error;
    }));
  }
  return modules.get(name);
}

async function openFeature(name, show, style) {
  const request = ++intent;
  try {
    const [feature] = await Promise.all([load(name), style && loadStyle(style), languageChange]);
    if (request === intent && !document.querySelector('dialog[open]')) show(feature);
  } catch {
    if (request === intent) notify(t('暂时无法打开，请检查网络后重试。仍可继续写作。', 'Check your connection and try again. You can keep writing.'));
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
  count.setAttribute('aria-label', t('现在可练 ' + due + ' 条', `${due} due for practice`));
  $('#openCards').title = count.getAttribute('aria-label');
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
  if (key === 'level') {
    for (const value of Object.keys(choices)) select.add(new Option('', value));
  }
  select.addEventListener('change', () => {
    current[key] = select.value;
    library.save();
    if (current.review || pending?.doc === current) notify(t('设置将在下次批改时生效', 'Changes apply to your next review.'));
  });
}

let selection;
editor.addEventListener('beforeinput', event => {
  selection = { start: editor.selectionStart, end: editor.selectionEnd, type: event.inputType };
});

function syncMirrorLayout() {
  const width = editor.clientWidth;
  if (width > 0) mirror.style.width = width + 'px';
  mirror.scrollTop = editor.scrollTop;
  mirror.scrollLeft = editor.scrollLeft;
}

if ('ResizeObserver' in window) new ResizeObserver(syncMirrorLayout).observe(editor);
window.addEventListener('resize', syncMirrorLayout);
document.fonts?.ready.then(syncMirrorLayout);

function renderMirror() {
  const text = $('#mirrorText');
  text.replaceChildren();
  let offset = 0;
  if (current.review && !current.review.readOnly) {
    for (const issue of current.review.issues) {
      if (issue.handled) continue;
      const mark = document.createElement('span');
      mark.className = 'review-mark ' + issue.severity
        + (activeSourceStart === issue.sourceStart ? ' active' : '');
      mark.dataset.sourceStart = String(issue.sourceStart);
      mark.textContent = issue.quote;
      text.append(current.text.slice(offset, issue.start), mark);
      offset = issue.end;
    }
  }
  const tail = current.text.slice(offset);
  text.append(current.text.endsWith('\n') ? tail + '\u200b' : tail);
  syncMirrorLayout();
}

function renderBlankStarter() {
  $('#blankStarter').hidden = current === example || Boolean(current.text.trim()) || pending?.doc === current;
}

function renderStats(submitting = false) {
  const count = wordCount(current.text);
  $('#wordCount').textContent = count;
  const paid = creditsLeft() > 0;
  $('#wordLimit').textContent = paid ? PAID_WORDS.toLocaleString('en') : MAX_WORDS;
  const problem = paid ? inputError(current.text, PAID_WORDS, PAID_BYTES) : inputError(current.text);
  const code = paid && ['too_long', 'too_large'].includes(problem) ? 'paid_' + problem : problem;
  const invalid = code && (code !== 'empty' || submitting || current.text.trim());
  $('#inputError').textContent = invalid ? errorText(code) : '';
  $('#longHint').hidden = paid || !['too_long', 'too_large'].includes(problem);
  $('#counter').classList.toggle('error', Boolean(invalid));
  const [words, bytes] = paid ? [PAID_WORDS, PAID_BYTES] : [MAX_WORDS, MAX_BYTES];
  $('#counter').title = t(`每篇最多 ${words} 个英文单词，且不超过 ${bytes} 字节。`, `Up to ${words} English words and ${bytes} bytes per essay.`);
  editor.setAttribute('aria-invalid', String(Boolean(invalid)));
  $('#copyDraft').disabled = !current.text;
  $('#openExport').disabled = $('#quotaExport').disabled = !current.text.trim() && !current.review;
  $('#clearDraft').disabled = !current.text && !current.review && !state.cards.some(card => card.essayId === current.id);
  renderBlankStarter();
  return code;
}

function renderDraft(typing = false) {
  $('#documentType').textContent = essayTitle(current);
  renderStats();
  if (creditsLeft()) renderQuota();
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

editor.addEventListener('input', () => {
  updateText(selection);
  selection = undefined;
});
editor.addEventListener('scroll', syncMirrorLayout);

function startRename() {
  if (!current || current === example || renaming) return;
  renaming = true;
  renameDirty = false;
  renameInitial = essayTitle(current);
  const input = $('#titleInput');
  input.value = renameInitial;
  $('#documentType').hidden = true;
  input.hidden = false;
  input.focus();
  input.select();
}

function finishRename(commit, restoreFocus = false) {
  if (!renaming) return;
  renaming = false;
  const input = $('#titleInput');
  const value = Array.from(input.value.trim()).slice(0, 48).join('');
  input.hidden = true;
  const heading = $('#documentType');
  heading.hidden = false;
  if (commit && renameDirty && value !== renameInitial && current && current !== example) {
    if (value !== current.title || current.promptId) {
      delete current.promptId;
      current.title = value;
      current.updatedAt = Date.now();
      library.save();
      heading.textContent = essayTitle(current);
      notify(t('已更新标题', 'Title updated'));
    }
  }
  if (restoreFocus) heading.focus();
}

$('#documentType').addEventListener('click', startRename);
$('#documentType').addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === 'F2') {
    event.preventDefault();
    startRename();
  }
});
$('#titleInput').addEventListener('input', () => { renameDirty = true; });
$('#titleInput').addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    finishRename(true, true);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    finishRename(false, true);
  }
});
$('#titleInput').addEventListener('blur', () => finishRename(true, false));

$('#loadTestDraft').addEventListener('click', () => {
  if (!current || current === example || current.text.trim() || pending?.doc === current) return;
  editText(current, testDraftText);
  syncEditor();
  editor.focus();
  editor.setSelectionRange(0, 0);
  notify(t('已填入测试短文，点击「批改这篇」即可实测真实 AI 批改。', 'Test draft loaded. Select Review this essay to try a real AI review.'));
});

function severityLabel(severity) {
  return severity === 'error' ? t('明确错误', 'Error') : t('可选表达', 'Optional edit');
}

// Sample wording can switch instantly. Preserve saved explanations and undo snapshots.
function reasonFor(issue) {
  if (current === example && example && example.review.issues.includes(issue)) {
    return issue.severity === 'error' ? preview.message : exampleReason();
  }
  return issue.message;
}

function feedbackElement(issue) {
  const item = $('#issueTemplate').content.firstElementChild.cloneNode(true);
  item.classList.add(issue.severity);
  item.querySelector('h3').textContent = severityLabel(issue.severity)
    + (issue.handled ? ' · ' + handledLabel(issue.handled) : '');
  item.querySelector('del').textContent = issue.quote;
  item.querySelector('ins').textContent = issue.replacement;
  const reason = item.querySelector('p');
  reason.textContent = reasonFor(issue);
  reason.lang = /\p{Script=Han}/u.test(reason.textContent) ? 'zh-CN' : 'en';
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
      bookmark.textContent = saved ? t('已收藏', 'Saved') : t('收藏', 'Save');
      bookmark.setAttribute('aria-pressed', String(saved));
      bookmark.title = saved ? t('从错题本移除', 'Remove from Practice') : t('收藏到错题本', 'Save for practice');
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
      notify(previous ? t('已从错题本移除', 'Removed from Practice') : t('已加入错题本', 'Saved for practice'));
    });
  }
  let feedback;
  if (!preview && current !== example) {
    feedback = document.createElement('button');
    feedback.type = 'button';
    feedback.className = 'flag-issue';
    feedback.textContent = t('这条建议有问题？', 'Report a problem');
    feedback.setAttribute('aria-haspopup', 'dialog');
    feedback.addEventListener('click', () => openFeature('feedback', m => m.openFeedback(), 'feedback'));
  }
  const actions = item.querySelector('.issue-actions');
  if (!preview && !current.review.readOnly && issue.handled === '已跳过' && canReopen(current, issue)) {
    const acceptButton = document.createElement('button');
    acceptButton.type = 'button';
    acceptButton.className = 'issue-apply secondary';
    acceptButton.textContent = t('重新采纳', 'Accept');
    acceptButton.addEventListener('click', () => reopenIssue(issue, true));
    const restoreButton = document.createElement('button');
    restoreButton.type = 'button';
    restoreButton.className = 'issue-reopen';
    restoreButton.textContent = t('恢复建议', 'Restore');
    restoreButton.addEventListener('click', () => reopenIssue(issue, false));
    actions.replaceChildren(acceptButton, restoreButton);
  } else if (preview || current.review.readOnly || issue.handled) {
    actions.remove();
  } else {
    item.classList.add('locatable');
    if (activeSourceStart === issue.sourceStart) item.classList.add('active');
    item.addEventListener('click', event => {
      if (event.target.closest('button, a, input, select, textarea')) return;
      if (window.getSelection()?.toString()) return;
      locateIssue(issue, item);
    });
    for (const action of ['apply', 'edit', 'skip']) {
      item.querySelector('.issue-' + action).addEventListener('click', () => handleIssue(issue, action));
    }
  }
  if (feedback) (actions.parentElement ? actions : item).append(feedback);
  return item;
}

function locateIssue(issue, card) {
  if (issue.handled || current.review?.readOnly || editor.value !== current.text
    || editor.value.slice(issue.start, issue.end) !== issue.quote) return;
  activeSourceStart = issue.sourceStart;
  for (const item of document.querySelectorAll('#issueList .review-issue.active')) {
    item.classList.remove('active');
  }
  card.classList.add('active');
  const mark = mirror.querySelector(`.review-mark[data-source-start="${issue.sourceStart}"]`);
  if (!mark) return;
  for (const item of mirror.querySelectorAll('.review-mark.active, .review-mark.pulse')) {
    item.classList.remove('active', 'pulse');
  }
  mark.classList.add('active');
  void mark.offsetWidth;
  mark.classList.add('pulse');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior = reducedMotion ? 'auto' : 'smooth';
  const targetTop = Math.max(0, mark.offsetTop - editor.clientHeight / 3);
  editor.scrollTo({ top: targetTop, behavior });
  syncMirrorLayout();
  if (narrowLayout.matches) {
    $('.editor-wrap').scrollIntoView({ behavior, block: 'center' });
  }
}

function reopenIssue(issue, accept) {
  if (editor.value !== current.text || !canReopen(current, issue) || !reopen(current, issue)) {
    notify(t('原文已变动，无法恢复这条建议。', 'The text has changed. This suggestion can no longer be restored.'));
    return;
  }
  if (accept) {
    if (!decide(current, issue, 'apply')) {
      syncEditor();
      notify(t('原文已变动，请手动核对。', 'The text has changed. Check the original.'));
      return;
    }
    syncEditor();
    const status = $('#reviewStatus');
    status.classList.remove('accepted');
    requestAnimationFrame(() => status.classList.add('accepted'));
    (!$('#exampleNext').hidden ? $('#trySentence') : $('#undo')).focus();
    notify(t('已重新采纳', 'Accepted'));
    return;
  }
  syncEditor();
  const openIndex = current.review.issues.filter(item => !item.handled).indexOf(issue);
  const next = document.querySelectorAll('#issueList .issue-apply')[openIndex];
  (next || $('#reviewTitle')).focus();
  notify(t('已恢复建议', 'Suggestion restored'));
}

function handleIssue(issue, action) {
  const index = current.review.issues.filter(item => !item.handled).indexOf(issue);
  if (index < 0 || editor.value !== current.text
    || editor.value.slice(issue.start, issue.end) !== issue.quote) {
    notify(t('原文已变动，请手动核对。', 'The text has changed. Check the original.'));
    return;
  }
  if (action === 'edit') {
    editor.focus();
    editor.setSelectionRange(issue.start, issue.end);
    const mark = mirror.querySelector(`.review-mark[data-source-start="${issue.sourceStart}"]`);
    if (mark) editor.scrollTop = Math.max(0, mark.offsetTop - editor.clientHeight / 3);
    syncMirrorLayout();
    return;
  }
  if (!decide(current, issue, action)) return notify(t('原文已变动，请手动核对。', 'The text has changed. Check the original.'));
  syncEditor();
  const remaining = document.querySelectorAll('#issueList .issue-apply');
  const next = remaining[index] || remaining[index - 1];
  (next || (!$('#exampleNext').hidden ? $('#trySentence') : $('#undo'))).focus();
  if (action === 'apply') {
    const status = $('#reviewStatus');
    status.classList.remove('accepted');
    requestAnimationFrame(() => status.classList.add('accepted'));
  }
  notify(action === 'apply' ? t('已采纳', 'Accepted') : t('已跳过', 'Skipped'));
}

function syncEditor() {
  intent++;
  const top = editor.scrollTop;
  editor.value = current.text;
  editor.scrollTop = top;
  selection = undefined;
  if (current !== example) library.save();
  renderDraft();
}

$('#undo').addEventListener('click', () => {
  if (editor.value !== current.text || !undo(current)) return notify(t('正文有变化，无法撤销。', 'The text has changed. Undo is unavailable.'));
  syncEditor();
  goToReview();
  notify(t('已撤销上一步', 'Last action undone'));
});

function reviewStatus(doc) {
  const { review, note } = doc;
  if (pending?.doc === doc && !pending.discarded) {
    if (pending.paid) return pendingText();
    return t('正在批改提交的版本，通常需要 10–15 秒…', 'Reviewing your submitted draft (usually takes 10–15 seconds)…');
  }
  if (note) return displayNote(note) + (review ? t(' 下面保留上次成功的反馈。', ' Your last review is still shown below.') : '');
  if (!review && creditsLeft()) return t('提交后会标出要改的地方，并对结构、衔接和语气给出整体建议。',
    'Request a review to see suggested edits, plus notes on structure, flow and tone.');
  if (!review) return t(
    `提交后会在原文标出最多 ${MAX_ISSUES} 处，并用${explain('中文', '英文')}解释修改理由。`,
    `Request a review to see up to ${MAX_ISSUES} suggestions in your draft, with explanations in ${explain('Chinese', 'English')}.`
  );
  if (review.readOnly) return t('提交后正文有改动。当前稿尚未批改，上次反馈仅供对照。', 'You edited this draft after submitting it. These suggestions apply to the previous version.');
  const count = review.issues.filter(issue => !issue.handled).length;
  if (count) {
    const errors = review.issues.filter(issue => !issue.handled && issue.severity === 'error').length;
    const parts = [];
    const optional = count - errors;
    if (errors) parts.push(t(errors + ' 处明确错误', `${errors} error${errors === 1 ? '' : 's'}`));
    if (optional) parts.push(t(optional + ' 处可选表达', `${optional} optional edit${optional === 1 ? '' : 's'}`));
    return parts.join(t('，', ' and ')) + t('。逐条看看怎么改。', '. Choose which edits to make.');
  }
  if (doc === example) return t('两处建议都看完了。试试把刚学的规则用在新句子里。', 'You’ve reviewed both suggestions. Try using the same rule in a new sentence.');
  return review.issues.length ? t('已处理 ' + review.issues.length + ' 处建议。对照原稿，再复制全文。', 'All done. Compare your draft with the original, then copy the text.')
    : t('本次批改没有发现明显问题。', 'No obvious issues found.');
}

function renderOverview(notes = []) {
  $('#overview').hidden = !notes.length;
  $('#overview').replaceChildren(...notes.map(({ area, message }) => {
    const note = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = areaLabel(area);
    note.append(label, message);
    note.lang = /\p{Script=Han}/u.test(message) ? 'zh-CN' : 'en';
    return note;
  }));
}

function renderProgress() {
  const bar = $('#reviewProgress');
  bar.hidden = !(pending?.paid && pending.doc === current && !pending.discarded);
  if (bar.hidden) return;
  bar.setAttribute('aria-label', t('批改进度', 'Review progress'));
  bar.max = pending.total || 1;
  // A sliver from the start shows that work is under way.
  bar.value = Math.max(pending.done, .15);
}

let renderedIssues;
function renderReview(typing = false) {
  const { review, note } = current;
  const issues = review?.issues || [];
  renderProgress();

  const status = $('#reviewStatus');
  status.classList.toggle('error', Boolean(note));
  const message = reviewStatus(current);
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle('pending', pending?.doc === current && !pending.discarded);
  $('#undo').hidden = !canUndo(current);
  renderBlankStarter();
  // Typing can move offsets without changing any visible advice or bookmark.
  const signature = [review?.id, review?.readOnly, ...issues.map(issue => (issue.handled || '') + ':' + canReopen(current, issue))].join('|');
  if (typing && signature === renderedIssues) return;
  renderedIssues = signature;
  const open = issues.filter(issue => !issue.handled);
  const handled = issues.filter(issue => issue.handled);
  if (activeSourceStart !== null && !open.some(issue => issue.sourceStart === activeSourceStart)) {
    activeSourceStart = null;
  }
  if (open.length && !typing) clearTrial();
  $('#exampleNext').hidden = current !== example || open.length > 0 || $('#trial').hasChildNodes();
  renderOverview(review?.overview);
  $('#issueList').replaceChildren(...open.map(issue => issueElement(issue)));
  $('#processedList').replaceChildren(...handled.map(issue => issueElement(issue)));
  $('#processed').hidden = !handled.length;
  $('#processedLabel').textContent = t('已处理 ' + handled.length + ' 处', `Reviewed (${handled.length})`);
  $('#copyReview').hidden = !issues.length && !review?.overview;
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

function renderReviewReady() {
  const bar = $('#reviewReady');
  bar.hidden = !reviewReadyState;
  if (!reviewReadyState) return;
  const failed = reviewReadyState === 'error';
  bar.classList.toggle('error', failed);
  $('#reviewReadyText').textContent = failed
    ? t('批改未完成，点击查看详情。', 'Review did not finish. View details.')
    : t('批改已完成，点击查看建议。', 'Review complete. View your suggestions.');
  $('#jumpToReady').textContent = failed ? t('查看详情', 'View details') : t('查看建议', 'View suggestions');
}

function showReviewReady(failed) {
  reviewReadyState = failed ? 'error' : 'done';
  renderReviewReady();
}

function hideReviewReady() {
  if (!reviewReadyState) return;
  reviewReadyState = null;
  renderReviewReady();
}

$('#jumpToReady').addEventListener('click', () => {
  hideReviewReady();
  goToReview();
});

if ('IntersectionObserver' in window) {
  new IntersectionObserver(entries => {
    if (reviewReadyState && narrowLayout.matches && entries.some(entry => entry.isIntersecting)) {
      hideReviewReady();
    }
  }, { threshold: 0.1 }).observe($('#reviewTitle'));
}

function showDocument(next) {
  intent++;
  finishRename(false);
  activeSourceStart = null;
  hideReviewReady();
  clearTrial();
  current = next;
  const personal = current !== example;
  selection = undefined;
  editor.value = next.text;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  renderDocumentLabels();
  $('#toolbarNewEssay').hidden = !personal;
  $('#submission').hidden = !personal;
  $('#scene').parentElement.hidden = !personal;
  $('#level').parentElement.hidden = !personal;
  $('#scene').value = sceneChoice(next.scene);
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

function renderDocumentLabels() {
  const personal = current !== example;
  const heading = $('#documentType');
  heading.lang = personal ? locale() : 'en';
  heading.classList.toggle('editable', personal);
  heading.tabIndex = personal ? 0 : -1;
  heading.title = personal ? t('点击重命名作文', 'Click to rename essay') : '';
  $('#exampleButton').textContent = personal ? t('试试示例', 'Try sample') : t('返回我的作文', 'My draft');
  $('#returnDraft').textContent = activeEssay().text.trim() ? t('继续我的草稿', 'Continue my draft') : t('写自己的作文', 'Write my own essay');
}

function clearTrial() {
  refreshTrial = undefined;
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
    refreshTrial = showTrial({
      root: $('#trial'), onReturn: returnToDraft, onReset: resetExample,
      returnLabel: $('#returnDraft').textContent
    });
  }, 'prompts');
}

function openExample(practice = false, reset = false) {
  return openFeature('example', feature => {
    const { newExample } = feature;
    exampleReason = feature.exampleReason;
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
$('#quotaExample').addEventListener('click', () => openExample());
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

async function commitRemoval(next, removed) {
  // Only leave the old essay once the deletion has been verified on disk.
  if (document.body.inert) return;
  document.body.inert = true;
  $('#library').inert = true;
  const saved = await library.save(next);
  $('#library').inert = false;
  document.body.inert = false;
  $('#library').close();
  if (!saved) {
    window.alert(saveError || t('未能确认删除结果，请先复制需要的内容，再刷新核对。', 'Could not confirm deletion. Copy any writing you want to keep before reloading.'));
    return;
  }
  removed?.();
  updateCount();
  showDocument(activeEssay());
  editor.focus();
}

function removeEssay(doc, clear) {
  const count = cardsFor(doc).length;
  const verb = clear ? t('清空', 'Clear') : t('删除', 'Delete');
  if (!window.confirm(syncing() ? t(
    `确定${verb}「${essayTitle(doc)}」吗？原稿、改稿、批改反馈和关联的 ${count} 条错题会从你的所有设备移除。30 天内可以在「账号」里恢复。`,
    `${verb} “${essayTitle(doc)}”? This removes the original, current draft, review and all linked practice cards (${count}) from all your devices. You can recover it in Account for 30 days.`
  ) : t(
    `确定${verb}「${essayTitle(doc)}」吗？原稿、改稿、批改反馈和关联的 ${count} 条错题都会移除，无法恢复。`,
    `${verb} “${essayTitle(doc)}”? This permanently removes the original, current draft, review and all linked practice cards (${count}).`
  ))) return;
  const cards = state.cards.filter(card => card.essayId !== doc.id);
  const essays = recentEssays().filter(item => item !== doc);
  // A new identity prevents a pending review from recreating deleted work.
  if (clear || !essays.length) essays.unshift(newEssay());
  const activeId = doc === current ? essays[0].id : current.id;
  commitRemoval({ ...state, activeId, cards, essays }, () => sync?.removed(doc.id));
}

function recentEssays() {
  return [...state.essays].sort((a, b) => b.updatedAt - a.updatedAt);
}

function progress(doc) {
  if (pending?.doc === doc && !pending.discarded) return t('批改中', 'Reviewing');
  if (doc.note) return t('批改未成功', 'Review failed');
  if (!doc.review) return t('尚未批改', 'Not reviewed');
  if (doc.review.readOnly) return t('仅供对照', 'Earlier review');
  const count = doc.review.issues.filter(issue => !issue.handled).length;
  if (count) return t(count + ' 处待处理', `${count} pending`);
  return doc.review.issues.length ? t('已处理', 'Done') : t('已批改', 'Reviewed');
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
    $('#backupStatus').textContent = t('备份功能未加载，请联网后重新打开「我的作文」。', 'Backup tools didn’t load. Reconnect and reopen My essays.');
  });
}));

function createEssay(title = '', promptId) {
  const doc = newEssay();
  if (title) {
    doc.title = title;
    doc.promptId = promptId;
    doc.scene = current.scene;
    doc.level = current.level;
  }
  state.essays.unshift(doc);
  selectEssay(doc);
}

$('#newEssay').addEventListener('click', () => createEssay());
$('#toolbarNewEssay').addEventListener('click', () => createEssay());
$('#openChallenge').addEventListener('click', () => openFeature('challenge', ({ openChallenge }) => {
  openChallenge({ onStart: createEssay, level: current.level || 'intermediate' });
}, 'prompts'));
$('#clearDraft').addEventListener('click', () => removeEssay(current, true));
$('#erase').addEventListener('click', () => {
  if (!window.confirm(syncing()
    ? t('清除这个浏览器里的全部作文、原稿、改稿、反馈和错题？这个浏览器会停止同步，云端副本和其他设备不受影响。', 'Erase all essays, drafts, reviews and practice cards in this browser? This browser stops syncing. Your cloud copy and other devices keep everything.')
    : t('清除这个浏览器里的全部作文、原稿、改稿、反馈和错题？清除后无法恢复，批改额度不会重置。', 'Permanently erase all essays, drafts, reviews and practice cards in this browser? This cannot be undone. Your review quota will not reset.'))) return;
  // Stop first, so that emptying this browser can never look like deleting everywhere.
  sync?.off();
  commitRemoval(newLibrary());
});

let exportReady = false;
function openExport() {
  openFeature('export', ({ setupExport }) => {
    if (!exportReady) setupExport(() => current);
    exportReady = true;
    $('#exportWord').disabled = $('#exportMarkdown').disabled = $('#printEssay').disabled = !current.text.trim();
    $('#printReport').disabled = !current.review;
    $('#exportOptions').showModal();
  });
}

$('#openExport').addEventListener('click', openExport);
$('#quotaExport').addEventListener('click', openExport);

function openCards() {
  openFeature('notebook', ({ openNotebook }) => {
    refreshNotebook = openNotebook({ library, notify, feedbackElement, onChange: updateCount });
  }, 'practice');
}

$('#openCards').addEventListener('click', openCards);
$('#quotaCards').addEventListener('click', openCards);
$('#notebook').addEventListener('close', () => {
  if ($('#notebook').open) return;
  refreshNotebook = undefined;
  renderReview();
});
$('#openReport').addEventListener('click', () => openFeature('report', ({ openReport }) => {
  openReport({ state, onPractice: openCards, onExample: () => openExample() });
}, 'practice'));

// Product links only select an offer. An existing payment link takes precedence over a product hint.
const entry = new URL(location.href);
// Paddle.js would open a link automatically. Remove it before loading the script and check it after sign-in.
const orders = entry.searchParams.getAll('_ptxn');
const paymentLink = orders.length === 1 && /^txn_[a-z\d]{26}$/.test(orders[0]) ? orders[0] : '';
if (orders.length) {
  entry.searchParams.delete('_ptxn');
  history.replaceState(history.state, '', entry);
}
const wanted = paymentLink ? 'order' : entry.hash.match(/^#buy-(pro|pack)$/)?.[1] ?? '';
const accountEntry = entry.hash === '#login' || Boolean(wanted);
let defaultWanted = wanted;
if (entry.searchParams.has('checkout') || entry.hash === '#login' || /^#buy-(pro|pack)$/.test(entry.hash)) {
  entry.searchParams.delete('checkout');
  if (entry.hash === '#login' || /^#buy-(pro|pack)$/.test(entry.hash)) entry.hash = '';
  history.replaceState(history.state, '', entry);
}

function renderAccount() {
  const toggle = $('#accountButton');
  const signedIn = Boolean(account.email);
  const label = signedIn ? t('账号', 'Account') : t('登录', 'Sign in');
  const canOpen = Boolean(account.open || signedIn || accountEntry);
  toggle.hidden = !canOpen;
  for (const node of document.querySelectorAll('.plan-buy')) node.hidden = !canOpen;
  toggle.dataset.signedIn = String(signedIn);
  toggle.querySelector('span').textContent = label;
  toggle.title = account.email ?? label;
}

async function openAccount(choice = defaultWanted) {
  const selected = typeof choice === 'string' ? choice : defaultWanted;
  // Checkout may fail immediately, before the previous dialog's close event has removed it.
  const closing = $('#account:not([open])');
  if (closing) await new Promise(resolve => closing.addEventListener('close', resolve, { once: true }));
  return openFeature('account', feature => {
    if (account.email && defaultWanted !== 'order') defaultWanted = '';
    feature.openAccount(account, async email => {
      account = { open: account.open, email };
      await refreshAccount();
      if (email && defaultWanted !== 'order') defaultWanted = '';
      resumeReview().catch(() => {});
      return account;
    }, () => sync, () => billing, selected);
  }, 'account');
}
$('#accountButton').addEventListener('click', () => openAccount());
$('#longBuy').addEventListener('click', () => openAccount('pro'));
$('#moreBuy').addEventListener('click', () => openAccount('pro'));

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
      notify(t('无法访问剪贴板，已选中全文，请手动复制。', 'Clipboard unavailable. Copy the selected text manually.'));
    } else {
      notify(t('无法访问剪贴板，请选中建议后手动复制。', 'Clipboard unavailable. Select and copy the suggestions manually.'));
    }
  }
}

function formatReview({ issues, overview = [] }) {
  return [
    ...overview.map(({ area, message }) => areaLabel(area) + '\n' + message),
    ...issues.map(issue => [severityLabel(issue.severity), issue.quote, issue.replacement, reasonFor(issue)].join('\n'))
  ].join('\n\n');
}

$('#copyDraft').addEventListener('click', () => copy(current.text, t('已复制全文', 'Draft copied')));
$('#copyReview').addEventListener('click', () => copy(formatReview(current.review), t('已复制批改建议', 'Suggestions copied')));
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

// Save the same note values as 1.3 so restoring a draft never depends on the UI locale.
const errors = {
  empty: '请先写下或粘贴一段英文。',
  too_large: `正文超过 ${MAX_BYTES} 字节，请缩短后再提交。`,
  too_long: `每篇最多 ${MAX_WORDS} 个英文单词，请缩短后再提交。`,
  invalid: '无法提交，请检查浏览器是否允许本站使用 Cookie，再刷新额度。',
  paused: '在线批改暂时关闭。你仍可编辑、复制或试用示例。',
  browser_limit: '本浏览器今天的免费批改次数已用完。',
  site_limit: '全站今天的免费批改次数已用完。',
  budget_limit: '全站本月的免费批改额度已用完。',
  ip_limit: '同一网络今天提交的批改太多，请明天再试。',
  busy: '本浏览器已有一篇作文正在批改，请稍后再试。',
  slow_down: '提交过于频繁，请稍后再试。',
  timeout: '批改超时，请稍后再试。',
  unavailable: '暂时无法完成批改，请稍后再试。',
  invalid_result: '批改结果不完整或无法核对原文，请稍后再试。',
  no_quota: '上次提交时额度不足或批改已暂停，请查看当前额度。',
  incomplete: '未收到完整的批改结果，请检查网络并刷新额度。',
  paid_too_large: `正文超过 ${PAID_BYTES} 字节，请缩短后再提交。`,
  paid_too_long: `每篇最多 ${PAID_WORDS} 个英文单词，请缩短后再提交。`,
  paid_failed: '批改没有完成，没有扣次数，请再试一次。',
  paid_lost: '没有取到批改结果。没完成的批改不扣次数，请检查网络后刷新页面。',
  paid_busy: '你的账号还有一篇作文正在批改，请等它完成。',
  no_credits: '剩余次数不够批改这一篇。',
  daily_limit: '这个账号 24 小时内提交太多，请明天再试。',
  signed_out: '登录已过期，请重新登录后再提交。'
};
const englishErrors = {
  empty: 'Write or paste some English first.',
  too_large: `Shorten your draft to ${MAX_BYTES} bytes or less.`,
  too_long: `Keep your draft to ${MAX_WORDS} English words or fewer.`,
  invalid: 'Check that cookies are enabled for this site, then refresh your quota.',
  paused: 'Reviews are paused. You can still write, copy text or try the sample.',
  browser_limit: 'You’ve used today’s free review in this browser.',
  site_limit: 'The site has used all its reviews for today.',
  budget_limit: 'The site has reached its monthly limit.',
  ip_limit: 'Too many reviews from this network today. Try again tomorrow.',
  busy: 'Another review is in progress. Try again shortly.',
  slow_down: 'Too many requests. Try again shortly.',
  timeout: 'The review timed out. Try again later.',
  unavailable: 'Review is unavailable. Try again later.',
  invalid_result: 'The review was incomplete or didn’t match the original. Try again later.',
  no_quota: 'Your last review was paused or over quota. Check your current allowance.',
  incomplete: 'The full review didn’t arrive. Check your connection and refresh your quota.',
  paid_too_large: `Shorten your draft to ${PAID_BYTES} bytes or less.`,
  paid_too_long: `Keep your draft to ${PAID_WORDS} English words or fewer.`,
  paid_failed: 'The review didn’t finish and wasn’t counted. Please try again.',
  paid_lost: 'The result didn’t arrive. Unfinished reviews aren’t counted. Check your connection and reload the page.',
  paid_busy: 'Your account has another review in progress. Wait for it to finish.',
  no_credits: 'You don’t have enough review credits left for this essay.',
  daily_limit: 'Too many reviews from this account in 24 hours. Try again tomorrow.',
  signed_out: 'You’ve been signed out. Sign in again, then submit.'
};
const errorText = code => t(errors[code], englishErrors[code]);
const quotaErrors = new Set(['browser_limit', 'site_limit', 'budget_limit', 'paused', 'no_quota']);
function displayNote(note) {
  const code = Object.keys(errors).find(key => errors[key] === note);
  if (!code) return note;
  let text = errorText(code);
  if (quotaErrors.has(code) && canReview()) {
    text += t(' 当前额度已恢复，可重新提交。', ' Quota is available again. You can submit this essay now.');
  }
  return text;
}

function readQuota(data) {
  if (typeof data?.enabled !== 'boolean' || ![0, 1].includes(data.remaining)
    || !Number.isInteger(data.siteRemaining) || data.siteRemaining < 0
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

function resetMessage(now, reset, monthly) {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const sameYear = reset.getFullYear() === now.getFullYear();
  const today = reset.toDateString() === now.toDateString();
  const next = reset.toDateString() === tomorrow.toDateString();
  const time = reset.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', hour12: t(false, true) });
  if (!monthly && sameYear && reset.getMonth() === now.getMonth() && (today || next)
      && now.getTimezoneOffset() === reset.getTimezoneOffset()) {
    const day = today ? t('今天', 'today') : t('明天', 'tomorrow');
    const hour = reset.getHours();
    const period = hour < 5 ? '凌晨' : hour < 9 ? '早上' : hour < 12 ? '上午'
      : hour < 13 ? '中午' : hour < 18 ? '下午' : '晚上';
    const clock = (hour % 12 || 12) + ':' + String(reset.getMinutes()).padStart(2, '0');
    return t(`${day}${period} ${clock} 恢复。`, ` Resets ${day} at ${time}.`);
  }
  const date = reset.toLocaleDateString(locale(), {
    year: sameYear ? undefined : 'numeric', month: 'short', day: 'numeric'
  });
  return t(`当地时间 ${date} ${time} 恢复。`, ` Resets on ${date} at ${time} local time.`);
}

let resetTimer;
function renderQuota() {
  clearTimeout(resetTimer);
  const left = creditsLeft();
  $('#useFree').hidden = $('#privacyPaid').hidden = true;
  if (left && current && current !== example) return renderCredits(left);
  const allowed = canReview();
  let personalLimit = false;
  let summary;
  if (!navigator.onLine) summary = t('离线中。可以继续写作和复习，联网后再批改。', 'Offline. You can write and practice. Reconnect for AI review.');
  else if (checking) summary = t('正在查询今日额度…', 'Checking today’s quota…');
  else if (pending) summary = t('正在批改提交的版本，通常需要 10–15 秒…', 'Reviewing your submitted draft (usually takes 10–15 seconds)…');
  else if (!quota) summary = t('未能确认剩余额度，请刷新额度。', 'Couldn’t check your quota. Refresh to try again.');
  else if (!quota.enabled && !quota.budgetResetAt) summary = errorText('paused');
  else {
    const monthly = Boolean(quota.budgetResetAt);
    const reset = new Date(quota.budgetResetAt || quota.resetAt);
    const now = new Date();
    const delay = reset - now;
    if (delay <= 0) {
      summary = monthly ? t('已到月额度恢复时间，请刷新额度。', 'The monthly quota has reset. Refresh to check it.') : t('已到每日重置时间，请刷新额度。', 'The daily quota has reset. Refresh to check it.');
    } else if (!allowed) {
      personalLimit = !quota.remaining && Date.parse(quota.resetAt) > now.getTime();
      const reasons = [];
      if (personalLimit) reasons.push(errorText('browser_limit'));
      if (monthly) reasons.push(errorText('budget_limit'));
      else if (!quota.siteRemaining) reasons.push(errorText('site_limit'));
      summary = reasons.join(t('', ' ')) + resetMessage(now, reset, monthly);
    }
    // Local midnight can be less or more than 24 hours away. Never poll the service.
    if (delay > 0) {
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      const daily = personalLimit ? Date.parse(quota.resetAt) : Infinity;
      resetTimer = setTimeout(renderQuota, Math.min(reset.getTime(), midnight, daily) - now + 50);
    }
  }
  if (summary) {
    $('#quota').textContent = summary;
  } else {
    $('#quota').textContent = t(`今天还可免费批改 ${quota.remaining} 篇`, `${quota.remaining} free review left today`);
  }
  $('#quotaActions').hidden = !personalLimit;
  $('#refreshStatus').hidden = !navigator.onLine || Boolean(allowed) || checking || Boolean(pending);
  const reviewButton = $('#reviewDraft');
  reviewButton.disabled = !allowed || checking || Boolean(pending);
  reviewButton.classList.toggle('pending', Boolean(pending));
  reviewButton.setAttribute('aria-busy', String(Boolean(pending)));
  $('#reviewLabel').textContent = pending ? t('批改中…', 'Reviewing…') : t('批改这篇', 'Review this essay');
  if (current?.note) renderReview(true);
}

const creditsLeft = () => (account.credits ?? []).reduce((sum, grant) => sum + (grant.until > Date.now() ? grant.left : 0), 0);
const pendingText = () => pending.total ? t(`正在批改，已完成 ${pending.done}/${pending.total}。可以先离开，1 小时内回来都能看到结果。`,
  `Reviewing, ${pending.done} of ${pending.total} parts done. You can leave and come back within an hour.`)
  : t('正在提交…', 'Submitting…');

// The same controls as renderQuota, for an account with reviews left.
function renderCredits(left) {
  const cost = creditsFor(wordCount(current.text));
  const online = navigator.onLine;
  $('#quota').textContent = !online ? t('离线中。可以继续写作和复习，联网后再批改。', 'Offline. You can write and practice. Reconnect for AI review.')
    : pending ? pending.paid ? pendingText() : t('正在批改提交的版本，通常需要 10–15 秒…', 'Reviewing your submitted draft (usually takes 10–15 seconds)…')
      : cost > left ? t(`超过 ${PAID_SINGLE.toLocaleString('en')} 词需扣 2 次，当前还剩 1 次。`, `Over ${PAID_SINGLE.toLocaleString('en')} words uses 2 credits. You have 1 left.`)
        : t(`剩余 ${left} 次额度${cost > 1 ? `，本篇扣 ${cost} 次` : ''}`, `${left} credit${left === 1 ? '' : 's'} left${cost > 1 ? `. This essay uses ${cost}` : ''}`);
  $('#privacyPaid').hidden = false;
  $('#quotaActions').hidden = $('#refreshStatus').hidden = true;
  $('#useFree').hidden = Boolean(pending) || !current.text.trim() || !canReview() || Boolean(inputError(current.text));
  $('#useFree').textContent = t('改用今天的免费批改', 'Use today’s free review');
  const reviewButton = $('#reviewDraft');
  reviewButton.disabled = !online || Boolean(pending) || cost > left;
  reviewButton.classList.toggle('pending', Boolean(pending));
  reviewButton.setAttribute('aria-busy', String(Boolean(pending)));
  $('#reviewLabel').textContent = pending ? t('批改中…', 'Reviewing…') : t('批改这篇', 'Review this essay');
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

// Shared by both kinds of review once the answer, or its absence, is known.
function endReview(doc, version) {
  const keep = !pending.discarded && state.essays.includes(doc);
  pending = null;
  renderQuota();
  const saved = keep ? library.save() : Promise.resolve(false);
  if ($('#library').open) renderLibrary();
  if (current === doc) {
    renderMirror();
    renderReview();
    const autoJump = keep && version === doc.version && !document.querySelector('dialog[open]')
      && [document.body, $('#reviewDraft'), $('#useFree')].includes(document.activeElement);
    if (autoJump) goToReview();
    else if (keep) showReviewReady(Boolean(doc.note));
  }
  return saved;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function paidNote(code) {
  if (['too_long', 'too_large', 'busy'].includes(code)) return errors['paid_' + code];
  return ['paused', 'no_credits', 'daily_limit', 'signed_out', 'empty', 'invalid'].includes(code) ? errors[code] : errors.paid_failed;
}

// The review runs on the server. Keep asking until it ends, through sleep, lost connections and reloads.
async function followReview(first) {
  const task = pending;
  const { doc } = task;
  const giveUp = Date.now() + 15 * 60000;
  let data = first;
  while (data === undefined || data?.state === 'running') {
    if (data) {
      Object.assign(task, { done: data.done, total: data.total });
      renderQuota();
      if (current === doc) renderReview(true);
    }
    await pause(document.hidden ? 4000 : 1500);
    try {
      const result = await request('/api/reviews', {}, 10000);
      data = result.ok ? result.data : result.data?.code === 'signed_out' ? { state: 'failed', code: 'signed_out' } : undefined;
    } catch {
      data = undefined;
    }
    if (!data && Date.now() > giveUp) data = null;
  }
  const version = doc.text === data?.text ? doc.version : 0;
  const present = !task.discarded && state.essays.includes(doc);
  let received = false;
  if (present && data?.state === 'done') {
    received = receiveReview(doc, data.text, version, data.issues, data.overview);
    if (!received) doc.note = errors.invalid_result;
  } else if (present && !(data?.state === 'none' && (task.resumed || syncing()))) {
    // Another tab, or another device in sync, has already collected it.
    doc.note = data?.state === 'failed' ? paidNote(data.code) : errors.paid_lost;
  }
  const saved = await endReview(doc, version);
  // Until the result is safely stored here, leave it on the server for another try.
  if (data?.id && (saved || !present || data.state === 'failed')) {
    request('/api/reviews', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: data.id }) }, 10000).catch(() => {});
  }
  await refreshAccount();
  // Going offline meanwhile also cleared the free allowance.
  if (!quota) refreshStatus();
}

async function paidReview() {
  if (renderStats(true)) return editor.focus();
  const doc = current;
  const body = {
    text: doc.text, scene: $('#scene').value, level: $('#level').value, explanation: explanationLanguage(), essay: doc.id
  };
  pending = { doc, paid: true, done: 0, total: 0 };
  hideReviewReady();
  renderQuota();
  renderReview();
  let first;
  try {
    const { ok, data } = await request('/api/reviews', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }, 20000);
    first = ok ? data : { state: 'failed', code: data?.code };
  } catch { /* It may have started all the same. Ask. */ }
  return followReview(first);
}

// A review started before this page was closed, or on this browser in another tab.
async function resumeReview() {
  if (pending || !account.email) return;
  const { ok, data } = await request('/api/reviews', {}, 10000);
  const doc = ok && state.essays.find(item => item.id === data.essay);
  // One from another device stays there for that device to collect.
  if (!doc || pending || data.state === 'none') return;
  pending = { doc, paid: true, resumed: true, done: data.done ?? 0, total: data.total ?? 0 };
  renderQuota();
  if (current === doc) renderReview();
  await followReview(data);
}

async function refreshAccount() {
  try {
    // Only clients that understand public checkout should receive public offers.
    const { ok, data } = await request('/api/account', { headers: { 'X-Swash-Checkout': 'public' } }, 12000);
    if (ok) account = data;
  } catch { /* Writing never depends on an account. */ }
  await Promise.all([setupSync(), setupBilling()]);
  renderAccount();
  if (!current) return;
  renderSaveStatus();
  renderStats();
  renderQuota();
  if (!current.review) renderReview();
}

// Loaded only for accounts that have Pro, or had it within the last 30 days.
async function setupSync() {
  if (sync || !account.email || !account.pro || account.pro + 30 * 86400000 <= Date.now()) return;
  try {
    const { createSync } = await load('sync');
    if (sync) return;
    sync = createSync({ library, request, onApplied, onStatus: renderSaveStatus, busy: () => Boolean(pending) || !account.email });
    library.changed = () => sync.schedule();
    sync.run();
  } catch { /* Everything is saved in this browser. The next visit tries again. */ }
}

// Loaded only for accounts that can buy or have bought.
async function setupBilling() {
  if (billing) return billing.identify(account);
  if (!(account.checkout || account.plan || account.receipts)) return;
  try {
    const { createBilling } = await load('billing');
    billing ??= createBilling(openAccount, account.checkout && paymentLink);
    billing.identify(account);
  } catch { /* The next visit tries again. */ }
}

// Another device's work has arrived. Leave the cursor and scroll position alone.
function onApplied({ copies }) {
  updateCount();
  if ($('#library').open) renderLibrary?.();
  refreshNotebook?.();
  if (copies.length) {
    const name = copies[0].title.replace(/（另一份）$| \(other version\)$/, '');
    notify(t(`「${name}」在两台设备上都改过，两份都保留了。`, `“${name}” was changed on two devices. Both versions were kept.`));
  }
  if (current === example) return;
  if (!state.essays.includes(current)) return showDocument(activeEssay());
  if (editor.value !== current.text) {
    const { selectionStart, selectionEnd, scrollTop } = editor;
    editor.value = current.text;
    editor.setSelectionRange(selectionStart, selectionEnd);
    editor.scrollTop = scrollTop;
  }
  $('#scene').value = sceneChoice(current.scene);
  $('#level').value = current.level || 'intermediate';
  renderDraft();
  renderSaveStatus();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) sync?.run(); });
window.addEventListener('online', () => sync?.run());
setInterval(() => { if (!document.hidden) sync?.run(); }, 60000);

async function reviewDraft(event) {
  if (event.detail > 1 || pending || checking || current === example) return;
  const free = event.currentTarget === $('#useFree');
  if (creditsLeft() && !free) return paidReview();
  if (!canReview()) return renderQuota();
  if (renderStats(true)) {
    editor.focus();
    return;
  }
  const doc = current;
  const { text, version } = doc;
  const scene = $('#scene').value;
  const level = $('#level').value;
  const explanation = explanationLanguage();
  const resetAt = quota.resetAt;
  pending = { doc };
  hideReviewReady();
  renderQuota();
  renderReview();
  try {
    const { ok, data } = await request('/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, scene, level, explanation })
    }, 42000);
    const responseQuota = readQuota(data);
    // A review crossing midnight needs a fresh cookie before the next submission.
    const crossedDay = responseQuota?.resetAt !== resetAt;
    quota = crossedDay && !responseQuota?.budgetResetAt ? null : responseQuota;
    if (pending.discarded || !state.essays.includes(doc)) return;
    if (!ok || data?.code) {
      const code = responseQuota?.budgetResetAt ? 'budget_limit' : data?.code;
      doc.note = Object.hasOwn(errors, code) ? errors[code] : errors.unavailable;
    } else if (!responseQuota || !receiveReview(doc, text, version, data.issues)) {
      doc.note = errors.invalid_result;
    }
  } catch {
    quota = null;
    if (!pending.discarded && state.essays.includes(doc)) doc.note = errors.incomplete;
  } finally {
    endReview(doc, version);
  }
}

$('#refreshStatus').addEventListener('click', refreshStatus);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderQuota();
});
window.addEventListener('offline', () => {
  quota = null;
  renderQuota();
});
window.addEventListener('online', refreshStatus);
$('#reviewDraft').addEventListener('click', reviewDraft);
$('#useFree').addEventListener('click', reviewDraft);
function renderLanguage() {
  const sceneSelect = $('#scene');
  const selectedScene = current?.scene || sceneSelect.value;
  sceneSelect.replaceChildren(...sceneOrder.map(value => new Option(sceneLabel(value), value)));
  sceneSelect.value = sceneChoice(selectedScene);
  for (const option of $('#level').options) option.textContent = levelLabel(option.value);
  $('#explanation').value = explanationLanguage();
  $('#quotaExample').textContent = t('试改范文（不占额度）', 'Try a sample (no quota used)');
  $('#quotaCards').textContent = t('去错题本复习', 'Open Practice');
  $('#quotaExport').textContent = t('导出当前稿', 'Export current draft');
  $('#previewIssue').replaceChildren(issueElement(preview, true));
  renderReviewReady();
  if (!current) return;
  renderDocumentLabels();
  library.refreshStatus();
  renderDraft();
  refreshTrial?.($('#returnDraft').textContent);
  updateCount();
  renderQuota();
  renderAccount();
}

$('#languageButton').addEventListener('click', async event => {
  const toggle = event.currentTarget;
  toggle.disabled = true;
  intent++;
  try {
    languageChange = switchInterface();
    if (await languageChange) {
      $('#toast').textContent = '';
      renderLanguage();
    } else notify('中文界面未能加载。Check your connection and try again.');
  } finally {
    languageChange = undefined;
    toggle.disabled = false;
  }
});
$('#explanation').addEventListener('change', event => {
  setExplanation(event.currentTarget.value);
  renderLanguage();
  if (current !== example) notify(t('讲解语言将在下次批改时生效，已有讲解保持原文。',
    'Applies to your next review. Saved explanations stay in their original language.'));
});
renderLanguage();
updateCount();
const params = new URL(location.href).searchParams;
if (params.get('example') === '1') {
  await openExample(params.get('practice') === '1');
  // A broken sample link must never reveal a personal draft on a shared screen.
  if (current !== example || !current) throw new Error('Could not load sample');
} else showDocument(activeEssay());
editor.disabled = false;
$('#languageButton').disabled = false;
renderQuota();
refreshStatus();
refreshAccount().then(() => {
  if (accountEntry) openAccount();
  return resumeReview();
}).catch(() => {});

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch(() => {
      if (!$('#toast').textContent) notify(t('本次无法启用离线访问，联网使用不受影响。', 'Offline access is unavailable. You can still use Swash online.'));
    });
}
