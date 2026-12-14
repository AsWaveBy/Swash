import { categoryLabel, classify } from './categories.js?v=1.4';
import { t } from './i18n.js';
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
  const title = element('h2', t('学习报告', 'Learning report'));
  title.id = 'reportTitle';
  report.setAttribute('aria-labelledby', title.id);
  heading.append(title, button(t('关闭', 'Close'), () => report.close()));
  report.append(heading);

  const { essays, words, due, scheduled, mastered, optional, errors, repeated } = summarize(state);
  const total = state.cards.length;
  report.append(
    element('h3', t(`本机作文 · ${essays} 篇，${words} 词`,
      `${essays} ${essays === 1 ? 'essay' : 'essays'} · ${words} ${words === 1 ? 'word' : 'words'}`)),
    element('p', t('只统计此浏览器中正文非空的作文。词数按当前稿中的英文单词计算。',
      'Counts nonempty essays in this browser and English words in your current drafts.')),
    element('h3', t(`错题本 · ${total} 条收藏`, `Practice · ${total} saved ${total === 1 ? 'card' : 'cards'}`)),
    element('p', t(`已到期 ${due} 条 · 已安排 ${scheduled} 条 · 已掌握 ${mastered} 条`,
      `${due} due · ${scheduled} scheduled · ${mastered} mastered`))
  );

  if (total) {
    const label = due ? t('去复习', 'Practice now') : scheduled ? t('提前复习', 'Practice early') : t('查看错题本', 'View cards');
    report.append(button(label, () => report.close('practice'), 'primary'));
    report.append(element('h3', t(`已收藏的明确错误 · ${total - optional} 条`, `Saved errors · ${total - optional}`)));
    if (errors.length) {
      const breakdown = element('ul');
      for (const [name, count] of errors) {
        const row = element('li', categoryLabel(name));
        row.append(element('strong', t(count + ' 条', String(count))));
        breakdown.append(row);
      }
      report.append(breakdown);
      if (repeated) {
        report.append(element('p', t(`多篇作文都提到了「${repeated}」，复习时可以多留意。`,
          `Several essays mention ${categoryLabel(repeated)}. Look out for it as you practice.`), 'report-hint'));
      }
    }
    const excluded = optional === 1 ? '1 optional edit' : `${optional} optional edits`;
    report.append(element('p', t(`按讲解粗分，每条收藏只计一次。另有 ${optional} 条可选表达，不计入错误。`,
      `Categories are estimated from the explanations. Each card counts once. The error count excludes ${excluded}.`)));
  } else {
    report.append(element('p', t('批改后，点建议旁的「收藏」就能开始复习。也可以先用范文练一句，不占批改额度。',
      'Select Save next to a suggestion to practice it here. Try the sample without using your daily review.')));
    report.append(button(t('试试范文', 'Try the sample'), () => report.close('example'), 'primary'));
  }

  report.addEventListener('close', () => {
    report.remove();
    if (report.returnValue === 'practice') onPractice();
    if (report.returnValue === 'example') onExample();
  }, { once: true });
  document.body.append(report);
  report.showModal();
}
