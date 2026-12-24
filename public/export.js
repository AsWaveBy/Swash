import { areaLabel, handledLabel, t } from './i18n.js';
import { localizedTitle } from './prompts.js?v=1.4.16';

function download(title, extension, type, data) {
  const name = Array.from(title || t('作文', 'Essay')).slice(0, 48).join('').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  const link = document.createElement('a');
  link.download = 'Swash-' + name + '.' + extension;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  link.click();
}

function markdown({ title, text }) {
  const escape = value => value.replace(/[\\`*_[\]<>#~|&]/g, '\\$&');
  const heading = title ? '# ' + escape(title) + '\n\n' : '';
  const body = escape(text).replace(/([^\n])\n(?=[^\n])/g, '$1  \n');
  download(title, 'md', 'text/markdown;charset=utf-8', heading + body);
}

const cjk = /[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef\u{20000}-\u{2ffff}]+/gu;

function escapeRtf(text) {
  // RTF uses a signed number and one fallback character per UTF-16 code unit.
  return text.replace(/\r\n|[\\{}]|[^\x20-\x7e]/g, char => {
    if (char === '\n' || char === '\r' || char === '\r\n') return '\\par\n';
    if (char === '\t') return '\\tab ';
    if ('\\{}'.includes(char)) return '\\' + char;
    const code = char.charCodeAt(0);
    return '\\u' + (code > 32767 ? code - 65536 : code) + '?';
  });
}

function rtfText(text, fallbackCjk = false) {
  if (!fallbackCjk) return escapeRtf(text);
  let result = '';
  let last = 0;
  for (const match of text.matchAll(cjk)) {
    if (match.index > last) result += escapeRtf(text.slice(last, match.index));
    result += '{\\f1 ' + escapeRtf(match[0]) + '}';
    last = match.index + match[0].length;
  }
  return result + escapeRtf(text.slice(last));
}

function word({ title, text }) {
  const english = t(false, true);
  const fonts = english
    ? '{\\f0\\fswiss Calibri;}{\\f1\\fnil Microsoft YaHei;}'
    : '{\\f0\\fnil Microsoft YaHei;}{\\f1\\fswiss Calibri;}';
  const header = `{\\rtf1\\ansi\\deff0\\uc1{\\fonttbl${fonts}}\\f0\\fs24 `;
  const heading = title ? '{\\b\\fs32 ' + rtfText(title, english) + '}\\par\\par\n' : '';
  download(title, 'rtf', 'application/rtf', header + heading + rtfText(text, english) + '}');
}

function add(parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function report(content, { title, text, review }) {
  add(content, 'h1', (title ? title + ' · ' : '') + t('批改报告', 'Review report'));
  add(content, 'h2', t('提交时的原稿', 'Submitted draft'));
  add(content, 'p', review.original).lang = 'en';
  if (review.original !== text) {
    add(content, 'h2', t('当前稿', 'Current draft'));
    add(content, 'p', text).lang = 'en';
  }
  add(content, 'h2', t('批改建议', 'Suggestions'));
  if (review.readOnly) add(content, 'p', t('上次反馈仅供对照，当前稿尚未批改。',
    'This feedback applies to your submitted draft. Your current draft has not been reviewed yet.'));
  for (const { area, message } of review.overview ?? []) {
    const item = add(content, 'article', '');
    add(item, 'h3', areaLabel(area));
    add(item, 'p', message).lang = /\p{Script=Han}/u.test(message) ? 'zh-CN' : 'en';
  }
  if (!review.issues.length) add(content, 'p', t('本次批改没有发现明显问题。', 'This review found no clear issues.'));
  review.issues.forEach((issue, i) => {
    const item = add(content, 'article', '');
    const label = issue.severity === 'error' ? t('明确错误', 'Error') : t('可选表达', 'Optional edit');
    const status = issue.handled ? handledLabel(issue.handled)
      : review.readOnly ? t('仅供对照', 'For reference') : t('待处理', 'Pending');
    add(item, 'h3', (i + 1) + '. ' + label + ' · ' + status);
    add(item, 'p', issue.quote + ' → ' + issue.replacement).lang = 'en';
    add(item, 'p', issue.message).lang = /\p{Script=Han}/u.test(issue.message) ? 'zh-CN' : 'en';
  });
}

function printEssay(doc, withReport) {
  if (withReport && !doc.review) return;
  document.querySelector('#exportOptions[open]')?.close();
  document.querySelector('#printContent')?.remove();
  const content = document.createElement('section');
  content.id = 'printContent';
  if (withReport) report(content, doc);
  else {
    if (doc.title) add(content, 'h1', doc.title);
    add(content, 'p', doc.text).lang = 'en';
  }
  document.body.append(content);
  window.addEventListener('afterprint', () => content.remove(), { once: true });
  window.print();
}

export function setupExport(getEssay) {
  function bind(selector, action) {
    document.querySelector(selector).addEventListener('click', () => {
      const doc = getEssay();
      if (doc) action({ ...doc, title: localizedTitle(doc) });
    });
  }
  bind('#exportMarkdown', markdown);
  bind('#exportWord', word);
  bind('#printEssay', doc => printEssay(doc, false));
  bind('#printReport', doc => printEssay(doc, true));
}
