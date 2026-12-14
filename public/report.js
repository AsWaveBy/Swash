import { classify } from './categories.js';
import { wordCount } from './limits.js';
import { cardStatus } from './schedule.js';
import { button, element } from './ui.js';

function summarize({ essays, cards }) {
  const now = Date.now();
  const totals = { essays: 0, words: 0, due: 0, scheduled: 0, mastered: 0, optional: 0 };
  for (const doc of essays) {
    if (!doc.text.trim()) continue;
    totals.essays++;
    totals.words += wordCount(doc.text);
  }

  const counts = new Map();
  const sources = new Map();
  let repeated;
  for (const card of cards) {
    totals[cardStatus(card, now)]++;
    if (card.severity === 'suggestion') {
      totals.optional++;
      continue;
    }
    const { category, rule } = classify(card.message);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    if (!rule || repeated) continue;
    // A conflict copy of a backup gets a new essay ID but keeps its review ID.
    // Require both multiple essays and multiple independent reviews.
    const source = sources.get(rule);
    if (!source) sources.set(rule, { essay: card.essayId, review: card.reviewId });
    else {
      source.otherEssay ||= source.essay !== card.essayId;
      source.otherReview ||= source.review !== card.reviewId;
      if (source.otherEssay && source.otherReview) repeated = rule;
    }
  }
  const errors = Array.from(counts).sort((a, b) => b[1] - a[1]);
  return { ...totals, errors, repeated };
}

export function openReport({ state, onPractice, onExample }) {
  const report = element('dialog');
  report.id = 'report';
  const heading = element('div', '', 'heading');
  const title = element('h2', '学习报告');
  title.id = 'reportTitle';
  report.setAttribute('aria-labelledby', title.id);
  heading.append(title, button('关闭', () => report.close()));
  report.append(heading);

  const { essays, words, due, scheduled, mastered, optional, errors, repeated } = summarize(state);
  const total = state.cards.length;
  report.append(
    element('h3', `本机作文 · ${essays} 篇，${words} 词`),
    element('p', '只统计此浏览器中正文非空的作文。词数按当前稿中的英文单词计算。'),
    element('h3', `错题本 · ${total} 条收藏`),
    element('p', `已到期 ${due} 条 · 已安排 ${scheduled} 条 · 已掌握 ${mastered} 条`)
  );

  if (total) {
    const label = due ? '去复习' : scheduled ? '提前复习' : '查看错题本';
    report.append(button(label, () => report.close('practice'), 'primary'));
    report.append(element('h3', `已收藏的明确错误 · ${total - optional} 条`));
    if (errors.length) {
      const breakdown = element('ul');
      for (const [name, count] of errors) {
        const row = element('li', name);
        row.append(element('strong', count + ' 条'));
        breakdown.append(row);
      }
      report.append(breakdown);
      if (repeated) {
        report.append(element('p', `多篇作文都提到了「${repeated}」，复习时可以多留意。`, 'report-hint'));
      }
    }
    report.append(element('p', `按中文讲解粗分，每条收藏只计一次。另有 ${optional} 条可选表达，不计入错误。`));
  } else {
    report.append(element('p', '批改后，点建议旁的「收藏」就能开始复习。也可以先用范文练一句，不占批改额度。'));
    report.append(button('试试范文', () => report.close('example'), 'primary'));
  }

  report.addEventListener('close', () => {
    report.remove();
    if (report.returnValue === 'practice') onPractice();
    if (report.returnValue === 'example') onExample();
  }, { once: true });
  document.body.append(report);
  report.showModal();
}
