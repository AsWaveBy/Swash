import { compareText } from './diff.js';
import { button, element } from './ui.js';

const intervals = [1, 3, 7];

function rating(label, hint, action) {
  const choice = button(label, action, 'secondary');
  choice.append(element('span', hint));
  return choice;
}

function passage(text, id) {
  const node = element('p', text);
  node.id = id;
  node.lang = 'en';
  return node;
}

// Only the current question owns the session. Leaving it removes its input,
// comparison and event handlers together, without storing a second draft.
export function startPractice({ notebook, root, queue, back, save, finish }) {
  let index = 0;
  const page = element('div', '', 'practice-page');
  root.replaceChildren(page);
  showQuestion();

  function showQuestion() {
    const card = queue[index];
    notebook.scrollTop = 0;
    if (!card) return finish(index);

    const task = card.severity === 'error' ? '改正错误' : '换种说法';
    const heading = element('h3', `第 ${index + 1} / ${queue.length} 题 · ${task}`);
    heading.id = 'practiceTask';
    const top = element('div', '', 'practice-row');
    top.append(heading, button('退出练习', back));
    const label = element('label', '你的改写');
    label.htmlFor = 'practiceAnswer';
    const answer = element('textarea');
    answer.id = label.htmlFor;
    answer.lang = 'en';
    answer.rows = 3;
    answer.autocomplete = 'off';
    answer.spellcheck = false;
    answer.setAttribute('aria-describedby', 'practiceTask practiceQuote');
    const reveal = button('查看建议', showFeedback, 'primary');
    reveal.disabled = true;
    answer.addEventListener('input', () => { reveal.disabled = !answer.value.trim(); });
    page.replaceChildren(top, passage(card.quote, 'practiceQuote'), label, answer, reveal);
    answer.focus({ preventScroll: true });

    function showFeedback() {
      const stage = Math.min(card.stage ?? 0, intervals.length - 1);
      const days = intervals[stage];
      const title = element('h3', '你的改写');
      title.tabIndex = -1;
      title.setAttribute('aria-describedby', 'practiceResponse practiceSuggestion practiceReason');
      const response = passage('', 'practiceResponse');
      const suggestion = passage('', 'practiceSuggestion');
      compareText(answer.value, card.replacement, response, suggestion);
      const hint = response.firstElementChild || suggestion.firstElementChild
        ? '高亮只标出差异，改法不止一种。你记住了吗？' : '改法不止一种。你记住了吗？';
      const reason = element('p', card.message);
      reason.id = 'practiceReason';
      const actions = element('div', '', 'practice-ratings');
      actions.append(
        rating('还没记住', '10 分钟后', () => rate(0, 10 * 60000)),
        rating('记住了', days + ' 天后', () => rate(stage + 1, days * 86400000)),
        rating('已掌握', '不再复习', () => rate(0, 0))
      );
      answer.value = '';
      page.replaceChildren(top, passage(card.quote, 'practiceQuote'), title, response,
        element('h3', '参考改法'), suggestion, reason, element('p', hint), actions);
      title.focus();
    }

    function rate(stage, delay) {
      card.mastered = !delay;
      card.stage = stage;
      card.dueAt = delay ? Date.now() + delay : 0;
      save();
      index++;
      showQuestion();
    }
  }
}
