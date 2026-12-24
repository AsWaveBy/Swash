import { levels, scenes } from './scenes.js';

let ui = 'en';
let teaching = 'en';
const valid = value => value === 'en' || value === 'zh';
const englishSceneOrder = ['general', 'academic', 'business', 'ielts', 'daily', 'cet4', 'cet6'];
export const t = (zh, en) => ui === 'en' ? en : zh;
export const explain = (zh, en) => teaching === 'en' ? en : zh;
export const locale = () => t('zh-CN', 'en');
export const explanationLanguage = () => teaching;
export const sceneOrder = () => ui === 'en' ? englishSceneOrder : Object.keys(scenes);
export const levelLabel = key => t(levels[key], {
  beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced'
}[key]);
export const sceneLabel = key => t(scenes[key], {
  general: 'General English', cet4: 'College English (CET-4)', cet6: 'College English (CET-6)',
  ielts: 'IELTS writing', academic: 'Academic writing', business: 'Business email', daily: 'Conversation'
}[key]);

// Keep the original decision values in the library so old backups still merge.
// Notes on a whole draft. A newer version may add areas this page does not know.
export function areaLabel(area) {
  return { structure: t('结构', 'Structure'), flow: t('衔接', 'Flow'), tone: t('语气', 'Tone') }[area] ?? area;
}

export function handledLabel(value) {
  return t(value, { '已采纳': 'Accepted', '已跳过': 'Skipped', '原文已改': 'Edited' }[value] ?? value);
}

function read(key) {
  try {
    const value = localStorage.getItem(key);
    if (valid(value)) return value;
  } catch { /* Storage is optional for display preferences. */ }
}

function write(key, value) {
  try { localStorage.setItem(key, value); } catch { /* This tab only. */ }
}

export function setExplanation(language) {
  if (!valid(language)) return;
  teaching = language;
  write('swash-explanation', teaching);
}

// Only translate marked, static text. Never walk the user's writing or saved feedback.
const original = new WeakMap();
let retry = false;
async function setInterface(language) {
  let chinese;
  if (language === 'zh') {
    let timer;
    try {
      const resource = import('./zh.js?v=1.4.12' + (retry ? '&retry=' + Date.now() : ''));
      const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 12000); });
      chinese = (await Promise.race([resource, timeout])).default;
    } catch {
      retry = true;
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  ui = language;
  document.documentElement.lang = locale();
  for (const root of [document, document.querySelector('#issueTemplate').content]) {
    for (const node of root.querySelectorAll('[data-copy]')) {
      if (!original.has(node)) original.set(node, node.textContent);
      node.textContent = chinese?.[node.dataset.copy] ?? original.get(node);
    }
  }
  for (const link of document.querySelectorAll('a[data-path]')) {
    link.href = 'https://aswaveby.com/' + t('zh/', '') + link.dataset.path;
  }
  document.title = t('Swash · 英语写作教练', 'Swash · English writing coach');
  document.querySelector('meta[name="description"]').content = t(
    '用 Swash 练习英语写作。粘贴英文短文，选择中文或英文讲解，逐条决定怎么改。由 ASWAVEBY LLC 运营，每天可免注册免费批改。',
    'Practice writing in English with Swash. Get explanations in English or Chinese and choose which edits to make. Operated by ASWAVEBY LLC — free daily review with no sign-up.'
  );
  document.querySelector('#learning').setAttribute('aria-label', t('本机学习', 'Learning tools'));
  const titleInput = document.querySelector('#titleInput');
  titleInput.setAttribute('aria-label', t('作文标题', 'Essay title'));
  titleInput.placeholder = t('留空则用正文开头', 'Leave blank to use the start of the essay');
  const editor = document.querySelector('#editor');
  editor.setAttribute('aria-label', t('英语作文正文', 'Essay text'));
  editor.placeholder = t('在这里写作，或粘贴一篇英语短文…', 'Write or paste your English draft here…');
  const theme = document.querySelector('#themeButton');
  theme.setAttribute('aria-label', t('深色模式', 'Dark mode'));
  theme.title = t('切换明暗模式', 'Toggle dark mode');
  const toggle = document.querySelector('#languageButton');
  toggle.querySelector('span').textContent = t('English', '中文');
  toggle.querySelector('span').lang = t('en', 'zh-CN');
  toggle.title = t('切换到英文', 'Switch to Chinese');
  const chineseOption = document.querySelector('#explanation option[value="zh"]');
  chineseOption.textContent = t('中文', 'Chinese');
  chineseOption.lang = locale();
  return true;
}

export async function initLanguages() {
  const initial = document.documentElement.lang === 'en' ? 'en' : 'zh';
  if (!await setInterface(initial)) throw new Error('Could not load Chinese');
  teaching = read('swash-explanation') ?? ui;
}

export async function switchInterface() {
  if (!await setInterface(t('en', 'zh'))) return false;
  write('swash-ui', ui);
  write('swash-explanation', teaching);
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
  return true;
}
