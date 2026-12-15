import { essayTitle } from './essay.js?v=1.4';
import { locale, t } from './i18n.js';
import { element, button } from './ui.js';

const $ = selector => document.querySelector(selector);
const pageSize = 8;

export function setupDocuments({ library, current, progress, selectEssay, removeEssay }) {
  const list = $('#essays');
  const pager = $('#essayPages');
  const dialog = $('#library');
  let page = 0;

  function turn(next) {
    page = next;
    render();
    list.querySelector('button')?.focus();
    dialog.scrollTop = 0;
  }

  function row(doc) {
    const item = element('div', '', 'essay-row');
    const open = button(essayTitle(doc), () => selectEssay(doc));
    const active = doc === current();
    if (active) open.setAttribute('aria-current', 'true');
    const time = new Date(doc.updatedAt).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
    open.append(element('span', (active ? t('当前 · ', 'Current · ') : '') + time + ' · ' + progress(doc)));
    const rename = button(t('改名', 'Rename'), () => {
      const name = window.prompt(t('作文标题（最多 48 个字，留空则用正文开头）',
        'Enter a title (up to 48 characters). Leave it blank to use the start of the essay.'), essayTitle(doc));
      if (name === null) return;
      delete doc.promptId;
      doc.title = Array.from(name.trim()).slice(0, 48).join('');
      doc.updatedAt = Date.now();
      library.save();
      turn(0);
      if (active) $('#documentType').textContent = essayTitle(doc);
    });
    item.append(open, rename, button(t('删除', 'Delete'), () => removeEssay(doc, false), 'danger'));
    return item;
  }

  function render() {
    const essays = [...library.state.essays].sort((a, b) => b.updatedAt - a.updatedAt);
    const pages = Math.ceil(essays.length / pageSize);
    page = Math.min(page, pages - 1);
    list.replaceChildren(...essays.slice(page * pageSize, (page + 1) * pageSize).map(row));
    pager.replaceChildren();
    if (pages > 1) {
      const prev = button(t('上一页', 'Previous'), () => turn(page - 1));
      const next = button(t('下一页', 'Next'), () => turn(page + 1));
      prev.disabled = page === 0;
      next.disabled = page === pages - 1;
      pager.append(prev, element('span', (page + 1) + ' / ' + pages), next);
    }
  }

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    list.replaceChildren();
    pager.replaceChildren();
    page = 0;
  });
  return render;
}
