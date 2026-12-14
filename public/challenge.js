import { levels } from './scenes.js';
import { button, element } from './ui.js';

const prompts = {
  beginner: [
    '你最喜欢家里的哪个角落？',
    '写一张邀请朋友来吃饭的便条',
    '今天出门前，你做了什么？',
    '介绍一件你随身带的小东西',
    '向朋友推荐一种家乡小吃',
    '写一写窗外正在发生的事',
    '明天多出一小时，你想做什么？',
    '给帮过你的人写一张感谢卡'
  ],
  intermediate: [
    '写信向新邻居介绍附近的好去处',
    '讲一次你把坏事变成好事的经历',
    '向朋友解释你为什么改了旅行计划',
    '怎样教初学者掌握你的一项爱好？',
    '描述一次让你改变看法的谈话',
    '给图书馆写信，建议举办一场活动',
    '独自旅行和结伴旅行，你更喜欢哪种？',
    '向新同学推荐一种高效的学习方法'
  ],
  advanced: [
    '城市应优先修建自行车道还是停车场？',
    '学校应如何平衡小组合作与个人评价？',
    '公共博物馆是否应该免费开放？',
    '远程办公会如何影响刚入职的年轻人？',
    '旧街区改造如何兼顾居民生活与旅游？',
    '推荐算法会拓宽还是限制我们的视野？',
    '企业应如何减少包装又不影响商品运输？',
    '大学应把社区服务列为毕业条件吗？'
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
  const title = element('h2', '每日写作挑战');
  title.id = 'challengeTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  heading.append(title, button('跳过', () => dialog.close()));

  const choices = element('fieldset');
  choices.append(element('legend', '选一道题，用英语写一篇新作文。'));
  for (const [key, name] of Object.entries(levels)) {
    const bank = prompts[key];
    const topic = bank[day % bank.length];
    const row = element('label');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'challengeLevel';
    radio.value = topic;
    radio.checked = key === level;
    const detail = element('span');
    detail.append(element('strong', name), ' · 建议 ' + lengths[key] + ' 词');
    row.append(radio, detail, element('strong', topic));
    choices.append(row);
  }

  const start = button('开始写作', () => {
    const selected = choices.querySelector('input:checked');
    if (!dialog.open || !selected) return;
    dialog.close();
    onStart(selected.value);
  }, 'primary');
  const actions = element('div', '', 'challenge-actions');
  actions.append(element('p', '保留原稿和当前写作设置。'), start);
  dialog.append(heading, choices, actions);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
