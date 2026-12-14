// Stable values shared by the editor, backups and Worker. Only IDs cross the wire.
export const scenes = {
  general: '通用英语', cet4: '大学英语四级', cet6: '大学英语六级', ielts: '雅思写作',
  academic: '学术英语', business: '商务邮件', daily: '日常交流'
};
export const levels = { beginner: '初级', intermediate: '中级', advanced: '高级' };

export function validPreferences({ scene, level }) {
  return (scene === undefined || (typeof scene === 'string' && Object.hasOwn(scenes, scene)))
    && (level === undefined || (typeof level === 'string' && Object.hasOwn(levels, level)));
}
