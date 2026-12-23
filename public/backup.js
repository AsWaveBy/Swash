import { validLibrary } from './essay.js?v=1.4';
import { t } from './i18n.js';

const feedback = ['sourceStart', 'quote', 'replacement', 'message', 'severity'];

// Keep a fixed field order for comparisons. Never include migration data or
// browser settings, and reject unknown fields in an incoming backup.
export function snapshot(state, importing = false) {
  function pick(item, keys) {
    const result = {};
    for (const key of keys) if (Object.hasOwn(item, key)) result[key] = item[key];
    if (importing && Object.keys(result).length !== Object.keys(item).length) throw new Error();
    return result;
  }

  const data = pick(state, ['schema', 'activeId', 'essays', 'cards']);
  data.essays = data.essays.map(item => {
    const doc = pick(item, ['id', 'title', 'text', 'version', 'updatedAt', 'review', 'note', 'scene', 'level']);
    if (doc.review !== null) {
      const review = pick(doc.review, ['id', 'original', 'readOnly', 'issues', 'overview']);
      review.issues = review.issues.map(issue => pick(issue, [...feedback, 'start', 'end', 'handled']));
      if (review.overview !== undefined) review.overview = review.overview.map(note => pick(note, ['area', 'message']));
      doc.review = review;
    }
    return doc;
  });
  data.cards = data.cards.map(card => pick(card,
    ['id', 'essayId', 'reviewId', ...feedback, 'mastered', 'dueAt', 'stage']));
  if (!validLibrary(data)) throw new Error();

  for (const doc of data.essays) {
    if (doc.text.includes('\r') || doc.review?.issues.some(issue =>
      !Number.isSafeInteger(issue.start) || issue.start < 0 || issue.end !== issue.start + issue.quote.length)) {
      throw new Error();
    }
  }
  const reviews = new Map(data.essays.map(doc => [doc.id, doc.review]));
  const ids = new Set();
  for (const card of data.cards) {
    const review = reviews.get(card.essayId);
    // Cards can outlive their review. When the source is still available,
    // verify the exact suggestion so another issue cannot appear bookmarked.
    if (ids.has(card.id) || (review?.id === card.reviewId
        && !review.issues.some(issue => feedback.every(key => issue[key] === card[key])))) throw new Error();
    ids.add(card.id);
  }
  return data;
}

function additions(local, incoming) {
  const essays = [];
  const cards = [];
  const mapped = new Map();
  const content = ({ id, ...doc }) => JSON.stringify(doc);
  const byId = new Map(local.essays.map(doc => [doc.id, content(doc)]));
  const byContent = new Map(Array.from(byId, ([id, value]) => [value, id]));
  for (const doc of incoming.essays) {
    const value = content(doc);
    // A previous import may already have copied this version under a fresh ID.
    let id = byId.get(doc.id) === value ? doc.id : byContent.get(value);
    if (!id) {
      id = byId.has(doc.id) ? crypto.randomUUID() : doc.id;
      essays.push({ ...doc, id });
    }
    mapped.set(doc.id, id);
  }

  const source = card => JSON.stringify([card.essayId, card.reviewId, ...feedback.map(key => card[key])]);
  const known = new Set(local.cards.map(source));
  const ids = new Set(local.cards.map(card => card.id));
  for (const item of incoming.cards) {
    const card = { ...item, essayId: mapped.get(item.essayId) };
    const key = source(card);
    if (known.has(key)) continue;
    if (ids.has(card.id)) card.id = crypto.randomUUID();
    known.add(key);
    cards.push(card);
  }
  return { essays, cards };
}

export function setupBackup({ library, notify, onImported }) {
  const dialog = document.querySelector('#library');
  const input = document.querySelector('#backupFile');
  const open = document.querySelector('#importLibrary');
  const status = document.querySelector('#backupStatus');
  function report(message) {
    status.textContent = message;
    notify(message);
  }

  document.querySelector('#exportLibrary').addEventListener('click', () => {
    try {
      const data = JSON.stringify(snapshot(library.state));
      const link = document.createElement('a');
      link.download = 'Swash-' + new Date().toISOString().slice(0, 10) + '.json';
      link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      link.click();
      report(t('已请求下载备份。文件含作文和批改内容，请妥善保管。',
        'Download requested. Keep the backup safe. It contains your essays and feedback.'));
    } catch {
      report(t('无法生成备份，请先复制需要的正文。', 'Could not create a backup. Copy any writing you want to keep.'));
    }
  });

  open.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || open.disabled) return;
    if (file.size > 16 * 1024 * 1024) return report(t('备份超过 16 MB，请检查是否选对了文件。',
      'This backup exceeds 16 MB. Check that you chose the right file.'));
    open.disabled = true;
    try {
      let added;
      try {
        const bytes = await file.arrayBuffer();
        if (!dialog.open || dialog.inert) return;
        const incoming = snapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), true);
        added = additions(snapshot(library.state), incoming);
      } catch {
        return report(t('无法读取备份，请选择完整的 Swash JSON 备份文件。',
          'Could not read this file. Choose a complete Swash JSON backup.'));
      }
      const { essays, cards } = added;
      const count = t(essays.length + ' 篇作文、' + cards.length + ' 条错题',
        essays.length + (essays.length === 1 ? ' essay' : ' essays') + ' and '
        + cards.length + (cards.length === 1 ? ' practice card' : ' practice cards'));
      if (!essays.length && !cards.length) return report(t('没有新内容，已有错题保留本机复习进度。',
        'Nothing new to import. Your practice progress is unchanged.'));
      if (!window.confirm(t('将新增 ' + count + '。有改动的作文另存一份，已有错题保留本机复习进度。确定导入吗？',
        'Import ' + count + '? Swash keeps changed essays as separate copies and preserves your progress on existing cards.'))) {
        return report(t('已取消导入。', 'Import canceled.'));
      }
      dialog.inert = document.body.inert = true;
      let saved;
      try {
        saved = await library.append(added);
      } finally {
        dialog.inert = document.body.inert = false;
      }
      if (!saved) {
        return report(t('未能确认导入结果。请检查浏览器存储空间和本机数据是否有变化，再重试。',
          'Could not confirm the import. Check browser storage space and any changes to your local data, then try again.'));
      }
      onImported();
      report(t('已导入 ' + count + '。', 'Imported ' + count + '.'));
    } finally {
      open.disabled = false;
    }
  });
}
