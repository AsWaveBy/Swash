import { explain, t } from './i18n.js';
import { button, element } from './ui.js';

const questions = [
  {
    task: () => t('改正错误', 'Fix the error'),
    quote: "She didn't went to school.",
    suggestion: "She didn't go to school.",
    reason: () => explain("didn't 已经表示过去，后面用动词原形 go，所以把 went 改成 go。",
      '“Didn’t” already marks the past. Use the base form “go” after it, so “went” becomes “go”.')
  },
  {
    task: () => t('用 if 换种说法', 'Rephrase with “if”'),
    quote: 'For the bus times, I can check my phone.',
    suggestion: 'If I need the bus times, I can check my phone.',
    reason: () => explain('原句也能表达意思。用 If I need the bus times 说清楚在什么情况下会查手机，读起来更自然。',
      'The original works too. “If I need the bus times” makes it clearer when you would check your phone.')
  }
];

function passage(text, id) {
  const node = element('p', text);
  node.id = id;
  node.lang = 'en';
  return node;
}

export function showTrial({ root, onReturn, onReset, returnLabel }) {
  root.hidden = false;
  const page = element('div', '', 'trial-page');
  const exits = element('div', '', 'trial-actions');
  const back = button('', () => exit(onReset));
  const write = button(returnLabel, () => exit(onReturn));
  const restart = button('', () => ask(0));
  root.replaceChildren(page, exits);
  let refreshPage;

  // Update only the labels. Keep the same input, selection and revealed answer.
  function refresh(label = write.textContent) {
    write.textContent = label;
    back.textContent = t('返回范文', 'Back to sample');
    restart.textContent = t('重来', 'Start over');
    refreshPage();
  }

  function exit(action) {
    root.replaceChildren();
    action();
  }

  function focus(node) {
    root.scrollIntoView({ block: 'nearest' });
    node.focus();
  }

  function finish() {
    write.className = 'primary';
    exits.replaceChildren(write, restart, back);
  }

  function ask(index) {
    const question = questions[index];
    if (!question) {
      const end = element('h3');
      refreshPage = () => { end.textContent = t('本轮试练结束', 'Practice complete'); };
      refresh();
      end.tabIndex = -1;
      page.replaceChildren(end);
      finish();
      focus(end);
      return;
    }

    const heading = element('h3');
    heading.id = 'trialTask';
    const position = `${index + 1} / ${questions.length}`;
    const task = () => t(`第 ${position} 题`, `Question ${position}`) + ' · ' + question.task();
    const label = element('label');
    label.htmlFor = 'trialAnswer';
    const answer = element('textarea');
    answer.id = label.htmlFor;
    answer.lang = 'en';
    answer.rows = 2;
    answer.autocomplete = 'off';
    answer.spellcheck = false;
    answer.setAttribute('aria-describedby', 'trialTask trialQuote');
    const reveal = button('', showFeedback, 'primary');
    reveal.disabled = true;
    answer.addEventListener('input', () => { reveal.disabled = !answer.value.trim(); });
    const next = () => ask(index + 1);
    const actions = element('div', '', 'trial-actions');
    const skip = button('', next);
    actions.append(reveal, skip);
    refreshPage = () => {
      heading.textContent = task();
      const hint = t('不保存，不占额度', 'Your answer isn’t saved. No quota is used.');
      label.replaceChildren(t('你的改写', 'Your rewrite'), element('span', hint));
      reveal.textContent = t('查看参考', 'Show answer');
      skip.textContent = t('跳过', 'Skip');
    };
    refresh();
    page.replaceChildren(heading, passage(question.quote, 'trialQuote'), label, answer, actions);
    write.className = 'secondary';
    exits.replaceChildren(write, back);
    if (index) exits.append(restart);
    focus(answer);

    function showFeedback() {
      const title = element('h3');
      title.tabIndex = -1;
      title.setAttribute('aria-describedby', 'trialSuggestion trialReason');
      const reason = element('p');
      reason.id = 'trialReason';
      const rewrite = element('h3');
      label.replaceWith(rewrite);
      answer.replaceWith(passage(answer.value.trim(), 'trialResponse'));
      actions.replaceWith(title, passage(question.suggestion, 'trialSuggestion'), reason);
      const advance = button('', next, 'primary');
      if (index + 1 < questions.length) {
        actions.replaceChildren(advance, restart);
        page.append(actions);
      } else finish();
      refreshPage = () => {
        heading.textContent = task();
        rewrite.textContent = t('你的改写', 'Your rewrite');
        title.textContent = t('参考改法', 'Suggested rewrite');
        reason.textContent = question.reason();
        reason.lang = explain('zh-CN', 'en');
        advance.textContent = t('下一题', 'Next question');
      };
      refresh();
      focus(title);
    }
  }

  ask(0);
  return refresh;
}
