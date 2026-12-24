// Stable values shared by the editor, backups and Worker. Only IDs cross the wire.
// ielts, cet4 and cet6 are IDs from earlier versions. They now mean kinds of writing. Do not rename
// them: a page that meets an unknown ID in a saved essay locks the whole library.
export const scenes = {
  general: '通用英语', ielts: '议论文', cet4: '学术短文', cet6: '学术短文',
  academic: '学术英语', business: '商务邮件', daily: '日常交流'
};
// cet4 and cet6 are one choice now. Essays saved with either ID show and review the same way.
export const sceneChoice = scene => scene === 'cet6' ? 'cet4' : Object.hasOwn(scenes, scene ?? '') ? scene : 'general';
export const levels = { beginner: '初级', intermediate: '中级', advanced: '高级' };

export function validPreferences({ scene, level }) {
  return (scene === undefined || (typeof scene === 'string' && Object.hasOwn(scenes, scene)))
    && (level === undefined || (typeof level === 'string' && Object.hasOwn(levels, level)));
}
