import { newEssay } from './essay.js?v=1.4';
import { receiveReview } from './actions.js?v=1.4';
import { explain } from './i18n.js';

const exampleText = `During my first chemistry experiment, I watched a clear liquid turn bright blue. I was so excited that I forgot to look at the clock.

Later, our teacher asked how long the color change had taken. I didn't wrote down the time. Neither did my lab partner.

We tried again. This time, my partner watched the liquid while I watched the clock.

I still remember the color. For the exact time, I can just open my notebook.`;

export function exampleReason() {
  return explain(
    '原句开头搭配略显生硬，改为条件句更自然，也能清楚表达需要准确时间时可查笔记。',
    '“For the exact time” sounds a little stiff. “If I need the exact time” makes it clear when you would check your notes.'
  );
}

export function newExample(firstIssue) {
  const issues = [
    { ...firstIssue }, {
      severity: 'suggestion',
      quote: 'For the exact time, I can just open my notebook.',
      replacement: 'If I need the exact time, I can just open my notebook.',
      message: exampleReason()
    }
  ];
  for (const issue of issues) {
    issue.start = exampleText.indexOf(issue.quote);
    issue.end = issue.start + issue.quote.length;
  }
  const doc = newEssay(exampleText);
  doc.title = 'My first chemistry experiment';
  receiveReview(doc, exampleText, doc.version, issues);
  return doc;
}
