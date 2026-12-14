import { compareText } from './diff.js?v=1.4';
import { t } from './i18n.js';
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

    const task = card.severity === 'error' ? t('改正错误', 'Fix the error') : t('换种说法', 'Rephrase the sentence');
    const position = `${index + 1} / ${queue.length}`;
    const heading = element('h3', t(`第 ${position} 题`, `Card ${position}`) + ' · ' + task);
    heading.id = 'practiceTask';
    const top = element('div', '', 'practice-row');
    top.append(heading, button(t('退出练习', 'End practice'), back));
    const label = element('label', t('你的改写', 'Your rewrite'));
    label.htmlFor = 'practiceAnswer';
    const answer = element('textarea');
    answer.id = label.htmlFor;
    answer.lang = 'en';
    answer.rows = 3;
    answer.autocomplete = 'off';
    answer.spellcheck = false;
    answer.setAttribute('aria-describedby', 'practiceTask practiceQuote');
    const reveal = button(t('查看建议', 'Show suggestion'), showFeedback, 'primary');
    reveal.disabled = true;
    answer.addEventListener('input', () => { reveal.disabled = !answer.value.trim(); });
    page.replaceChildren(top, passage(card.quote, 'practiceQuote'), label, answer, reveal);
    answer.focus({ preventScroll: true });

    function showFeedback() {
      const stage = Math.min(card.stage ?? 0, intervals.length - 1);
      const days = intervals[stage];
      const title = element('h3', t('你的改写', 'Your rewrite'));
      title.tabIndex = -1;
      title.setAttribute('aria-describedby', 'practiceResponse practiceSuggestion practiceReason');
      const response = passage('', 'practiceResponse');
      const suggestion = passage('', 'practiceSuggestion');
      compareText(answer.value, card.replacement, response, suggestion);
      const hint = response.firstElementChild || suggestion.firstElementChild
        ? t('高亮只标出差异，改法不止一种。你记住了吗？',
          'Highlights show differences. Other answers can also work. How well did you remember this?')
        : t('改法不止一种。你记住了吗？', 'Other answers can also work. How well did you remember this?');
      const reason = element('p', card.message);
      reason.lang = /\p{Script=Han}/u.test(card.message) ? 'zh-CN' : 'en';
      reason.id = 'practiceReason';
      const actions = element('div', '', 'practice-ratings');
      actions.append(
        rating(t('还没记住', 'Again'), t('10 分钟后', 'In 10 min'), () => rate(0, 10 * 60000)),
        rating(t('记住了', 'Got it'), t(days + ' 天后', days === 1 ? 'In 1 day' : `In ${days} days`),
          () => rate(stage + 1, days * 86400000)),
        rating(t('已掌握', 'Mastered'), t('不再复习', 'Done'), () => rate(0, 0))
      );
      answer.value = '';
      page.replaceChildren(top, passage(card.quote, 'practiceQuote'), title, response,
        element('h3', t('参考改法', 'Suggested rewrite')), suggestion, reason, element('p', hint), actions);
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
