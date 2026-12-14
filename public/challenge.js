import { levelLabel, t } from './i18n.js';
import { button, element } from './ui.js';

const prompts = {
  beginner: [
    ['你最喜欢家里的哪个角落？', 'What’s your favorite spot at home?'],
    ['写一张邀请朋友来吃饭的便条', 'Write a note inviting a friend to dinner.'],
    ['今天出门前，你做了什么？', 'What did you do before leaving home today?'],
    ['介绍一件你随身带的小东西', 'Describe a small item you carry with you.'],
    ['向朋友推荐一种家乡小吃', 'Recommend a snack from your hometown.'],
    ['写一写窗外正在发生的事', 'What’s happening outside your window?'],
    ['明天多出一小时，你想做什么？', 'How would you spend an extra hour tomorrow?'],
    ['给帮过你的人写一张感谢卡', 'Write a note to thank someone who helped you.']
  ],
  intermediate: [
    ['写信向新邻居介绍附近的好去处', 'Write to a new neighbor about places to visit.'],
    ['讲一次你把坏事变成好事的经历', 'When did you turn a setback into an opportunity?'],
    ['向朋友解释你为什么改了旅行计划', 'Tell a friend why your travel plans changed.'],
    ['怎样教初学者掌握你的一项爱好？', 'How would you teach your hobby to a beginner?'],
    ['描述一次让你改变看法的谈话', 'Describe a conversation that changed your mind.'],
    ['给图书馆写信，建议举办一场活动', 'Write to a library to suggest an event.'],
    ['独自旅行和结伴旅行，你更喜欢哪种？', 'Would you rather travel alone or with others?'],
    ['向新同学推荐一种高效的学习方法', 'Share a study tip with a new classmate.']
  ],
  advanced: [
    ['城市应优先修建自行车道还是停车场？', 'Should cities favor bike lanes over parking?'],
    ['学校应如何平衡小组合作与个人评价？', 'How should teachers grade group projects?'],
    ['公共博物馆是否应该免费开放？', 'Should public museums offer free admission?'],
    ['远程办公会如何影响刚入职的年轻人？', 'How does remote work affect young new hires?'],
    ['旧街区改造如何兼顾居民生活与旅游？', 'Can tourism in old towns work for locals too?'],
    ['推荐算法会拓宽还是限制我们的视野？', 'Do algorithms limit or expand our horizons?'],
    ['企业应如何减少包装又不影响商品运输？', 'How can firms ship safely with less packaging?'],
    ['大学应把社区服务列为毕业条件吗？', 'Should colleges require community service?']
  ]
};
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
    const topic = t(...bank[day % bank.length]);
    const row = element('label');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'challengeLevel';
    radio.value = topic;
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
    onStart(selected.value);
  }, 'primary');
  const actions = element('div', '', 'challenge-actions');
  actions.append(element('p', t('保留原稿和当前写作设置。', 'Your current draft and settings stay intact.')), start);
  dialog.append(heading, choices, actions);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
