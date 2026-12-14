import { button, element } from './ui.js';

const questions = [
  {
    task: '改正错误',
    quote: "She didn't went to school.",
    suggestion: "She didn't go to school.",
    reason: "didn't 已经表示过去，后面用动词原形 go，所以把 went 改成 go。"
  },
  {
    task: '用 if 换种说法',
    quote: 'For the bus times, I can check my phone.',
    suggestion: 'If I need the bus times, I can check my phone.',
    reason: '原句也能表达意思。用 If I need the bus times 说清楚在什么情况下会查手机，读起来更自然。'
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
  const back = button('返回范文', () => exit(onReset));
  const write = button(returnLabel, () => exit(onReturn));
  const restart = button('重来', () => ask(0));
  root.replaceChildren(page, exits);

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
      const end = element('h3', '本轮试练结束');
      end.tabIndex = -1;
      page.replaceChildren(end);
      finish();
      focus(end);
      return;
    }

    const heading = element('h3', `第 ${index + 1} / ${questions.length} 题 · ${question.task}`);
    heading.id = 'trialTask';
    const label = element('label', '你的改写');
    label.htmlFor = 'trialAnswer';
    label.append(element('span', '不保存，不占额度'));
    const answer = element('textarea');
    answer.id = label.htmlFor;
    answer.lang = 'en';
    answer.rows = 2;
    answer.autocomplete = 'off';
    answer.spellcheck = false;
    answer.setAttribute('aria-describedby', 'trialTask trialQuote');
    const reveal = button('查看参考', showFeedback, 'primary');
    reveal.disabled = true;
    answer.addEventListener('input', () => { reveal.disabled = !answer.value.trim(); });
    const next = () => ask(index + 1);
    const actions = element('div', '', 'trial-actions');
    actions.append(reveal, button('跳过', next));
    page.replaceChildren(heading, passage(question.quote, 'trialQuote'), label, answer, actions);
    write.className = 'secondary';
    exits.replaceChildren(write, back);
    if (index) exits.append(restart);
    focus(answer);

    function showFeedback() {
      const title = element('h3', '参考改法');
      title.tabIndex = -1;
      title.setAttribute('aria-describedby', 'trialSuggestion trialReason');
      const reason = element('p', question.reason);
      reason.id = 'trialReason';
      label.replaceWith(element('h3', '你的改写'));
      answer.replaceWith(passage(answer.value.trim(), 'trialResponse'));
      actions.replaceWith(title, passage(question.suggestion, 'trialSuggestion'), reason);
      if (index + 1 < questions.length) {
        actions.replaceChildren(button('下一题', next, 'primary'), restart);
        page.append(actions);
      } else finish();
      focus(title);
    }
  }

  ask(0);
}
