const intervals = [1, 3, 7];

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function button(label, action, style = '') {
  const node = element('button', label, style);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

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

function nextReview(time) {
  return '下次复习时间是 ' + new Date(time).toLocaleString('zh-CN', {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  }) + '。';
}

export function setupPractice({ library, notify, renderCards }) {
  const notebook = document.querySelector('#notebook');
  const root = document.querySelector('#practice');
  const list = document.querySelector('#savedCards');
  const summary = document.querySelector('#cardSummary');
  const pending = () => library.state.cards.filter(card => !card.mastered)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  let timer;

  function reset() {
    clearTimeout(timer);
    list.hidden = !library.state.cards.length;
    summary.hidden = false;
    root.replaceChildren();
  }

  notebook.addEventListener('close', () => {
    list.open = false;
    reset();
  });

  function back() {
    renderCards();
    (root.querySelector('button') || document.querySelector('#cardsTitle')).focus();
    notebook.scrollTop = 0;
  }

  function start(queue) {
    clearTimeout(timer);
    list.open = false;
    list.hidden = summary.hidden = true;
    const warning = element('p', '', 'practice-warning');
    warning.setAttribute('role', 'alert');
    const page = element('div', '', 'practice-page');
    root.replaceChildren(warning, page);
    let index = 0;

    function showQuestion() {
      const card = queue[index];
      notebook.scrollTop = 0;
      if (!card) {
        const next = pending()[0];
        const done = button('返回错题本', back, 'secondary');
        const result = element('h3', `本轮已复习 ${index} 条`);
        result.id = 'practiceResult';
        done.setAttribute('aria-describedby', result.id);
        const schedule = !next ? '所有错题都已掌握。' : next.dueAt > Date.now()
          ? nextReview(next.dueAt) : '还有到期的错题，可以返回继续复习。';
        page.replaceChildren(result, element('p', schedule), done);
        done.focus();
        return;
      }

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
        const title = element('h3', '参考改法');
        title.tabIndex = -1;
        title.setAttribute('aria-describedby', 'practiceSuggestion practiceReason');
        const reason = element('p', card.message);
        reason.id = 'practiceReason';
        const actions = element('div', '', 'practice-ratings');
        actions.append(
          rating('还没记住', '10 分钟后', () => rate(0, 10 * 60000)),
          rating('记住了', days + ' 天后', () => rate(stage + 1, days * 86400000)),
          rating('已掌握', '不再复习', () => rate(0, 0))
        );
        label.replaceWith(element('h3', '你的改写'));
        answer.replaceWith(passage(answer.value, 'practiceResponse'));
        reveal.replaceWith(title, passage(card.replacement, 'practiceSuggestion'), reason,
          element('p', '改法不止一种。你记住了吗？'), actions);
        title.focus();
      }

      async function rate(stage, delay) {
        card.mastered = !delay;
        card.stage = stage;
        card.dueAt = delay ? Date.now() + delay : 0;
        index++;
        showQuestion();
        const saved = await library.save();
        const message = '复习进度未能保存，刷新后可能丢失。';
        if (!saved && !warning.isConnected) notify(message);
        warning.textContent = saved ? '' : message;
      }
    }

    showQuestion();
  }

  return function refreshPractice() {
    const focused = root.contains(document.activeElement);
    reset();
    const cards = pending();
    if (!cards.length) return;
    const now = Date.now();
    const due = cards.filter(card => !card.dueAt || card.dueAt <= now);
    const next = cards[due.length];
    const row = element('div', '', 'practice-row');
    const launch = due.length
      ? button(`开始复习 · ${due.length} 条`, () => start(due), 'primary')
      : button('提前复习', () => start(cards), 'secondary');
    row.append(launch, element('p', due.length ? '先自己改写，再看建议。不占批改额度。' : nextReview(next.dueAt)));
    root.append(row);
    if (focused) launch.focus();
    if (next) timer = setTimeout(refreshPractice, Math.min(next.dueAt - now + 50, 86400000));
  };
}
