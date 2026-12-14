import { essayTitle } from './essay.js';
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
    const time = new Date(doc.updatedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
    open.append(element('span', (active ? '当前 · ' : '') + time + ' · ' + progress(doc)));
    const rename = button('改名', () => {
      const name = window.prompt('作文标题（最多 48 个字，留空则用正文开头）', essayTitle(doc));
      if (name === null) return;
      doc.title = Array.from(name.trim()).slice(0, 48).join('');
      doc.updatedAt = Date.now();
      library.save();
      turn(0);
      if (active) $('#documentType').textContent = essayTitle(doc);
    });
    item.append(open, rename, button('删除', () => removeEssay(doc, false), 'danger'));
    return item;
  }

  function render() {
    const essays = [...library.state.essays].sort((a, b) => b.updatedAt - a.updatedAt);
    const pages = Math.ceil(essays.length / pageSize);
    page = Math.min(page, pages - 1);
    list.replaceChildren(...essays.slice(page * pageSize, (page + 1) * pageSize).map(row));
    pager.replaceChildren();
    if (pages > 1) {
      const prev = button('上一页', () => turn(page - 1));
      const next = button('下一页', () => turn(page + 1));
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
