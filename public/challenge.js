import { levelLabel, t } from './i18n.js';
import { prompts } from './prompts.js?v=1.4.12';
import { button, element } from './ui.js';

const lengths = { beginner: '40–60', intermediate: '80–120', advanced: '150–200' };

export function openChallenge({ onStart, level = 'intermediate' }) {
  const previous = document.querySelector('#challenge');
  if (previous?.open) return;
  previous?.remove();
  // Count local calendar dates, independent of daylight saving transitions.
  const now = new Date();
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  const dialog = element('dialog');
  dialog.id = 'challenge';
  const heading = element('div', '', 'heading');
  const title = element('h2', t('每日写作挑战', 'Daily challenge'));
  title.id = 'challengeTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  heading.append(title, button(t('跳过', 'Skip'), () => dialog.close()));

  const choices = element('fieldset');
  choices.append(element('legend', t('选一道题，用英语写一篇新作文。', 'Choose a prompt and write a new essay in English.')));
  for (const [key, bank] of Object.entries(prompts)) {
    const topics = Object.entries(bank);
    const [promptId, pair] = topics[day % topics.length];
    const topic = t(...pair);
    const row = element('label');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'challengeLevel';
    radio.value = topic;
    radio.dataset.promptId = promptId;
    radio.checked = key === level;
    const detail = element('span');
    detail.append(element('strong', levelLabel(key)), t(` · 建议 ${lengths[key]} 词`, ` · Aim for ${lengths[key]} words`));
    row.append(radio, detail, element('strong', topic));
    choices.append(row);
  }

  const start = button(t('开始写作', 'Start writing'), () => {
    const selected = choices.querySelector('input:checked');
    if (!dialog.open || !selected) return;
    dialog.close();
    onStart(selected.value, selected.dataset.promptId);
  }, 'primary');
  const actions = element('div', '', 'challenge-actions');
  actions.append(element('p', t('保留原稿和当前写作设置。', 'Your current draft and settings stay intact.')), start);
  dialog.append(heading, choices, actions);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
