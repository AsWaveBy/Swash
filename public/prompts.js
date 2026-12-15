import { t } from './i18n.js';

// Keep these IDs stable when reordering the daily rotation.
export const prompts = {
  beginner: {
    favoriteSpot: ['你最喜欢家里的哪个角落？', 'What’s your favorite spot at home?'],
    dinnerNote: ['写一张邀请朋友来吃饭的便条', 'Write a note inviting a friend to dinner.'],
    morning: ['今天出门前，你做了什么？', 'What did you do before leaving home today?'],
    smallItem: ['介绍一件你随身带的小东西', 'Describe a small item you carry with you.'],
    hometownSnack: ['向朋友推荐一种家乡小吃', 'Recommend a snack from your hometown.'],
    window: ['写一写窗外正在发生的事', 'What’s happening outside your window?'],
    extraHour: ['明天多出一小时，你想做什么？', 'How would you spend an extra hour tomorrow?'],
    thankYou: ['给帮过你的人写一张感谢卡', 'Write a note to thank someone who helped you.']
  },
  intermediate: {
    neighbor: ['写信向新邻居介绍附近的好去处', 'Write to a new neighbor about places to visit.'],
    setback: ['讲一次你把坏事变成好事的经历', 'When did you turn a setback into an opportunity?'],
    travelPlans: ['向朋友解释你为什么改了旅行计划', 'Tell a friend why your travel plans changed.'],
    hobby: ['怎样教初学者掌握你的一项爱好？', 'How would you teach your hobby to a beginner?'],
    conversation: ['描述一次让你改变看法的谈话', 'Describe a conversation that changed your mind.'],
    libraryEvent: ['给图书馆写信，建议举办一场活动', 'Write to a library to suggest an event.'],
    travelCompany: ['独自旅行和结伴旅行，你更喜欢哪种？', 'Would you rather travel alone or with others?'],
    studyTip: ['向新同学推荐一种高效的学习方法', 'Share a study tip with a new classmate.']
  },
  advanced: {
    bikeLanes: ['城市应优先修建自行车道还是停车场？', 'Should cities favor bike lanes over parking?'],
    groupProjects: ['学校应如何平衡小组合作与个人评价？', 'How should teachers grade group projects?'],
    museums: ['公共博物馆是否应该免费开放？', 'Should public museums offer free admission?'],
    remoteWork: ['远程办公会如何影响刚入职的年轻人？', 'How does remote work affect young new hires?'],
    tourism: ['旧街区改造如何兼顾居民生活与旅游？', 'Can tourism in old towns work for locals too?'],
    algorithms: ['推荐算法会拓宽还是限制我们的视野？', 'Do algorithms limit or expand our horizons?'],
    packaging: ['企业应如何减少包装又不影响商品运输？', 'How can firms ship safely with less packaging?'],
    communityService: ['大学应把社区服务列为毕业条件吗？', 'Should colleges require community service?']
  }
};

const byId = new Map(Object.values(prompts).flatMap(bank => Object.entries(bank)));

// Old drafts and backups have no prompt ID. A matching title alone is not enough.
export function localizedTitle({ title, promptId }) {
  const pair = byId.get(promptId);
  return pair?.includes(title) ? t(...pair) : title;
}
