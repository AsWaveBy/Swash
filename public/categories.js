export const categories = ['语法', '词汇', '搭配', '表达', '未分类'];

// Only a specific rule can justify a cross-essay reminder. A broad category
// (even an exact match such as “搭配”) is not evidence of the same mistake.
const clues = [
  { pattern: /主谓(?:不)?一致|第三人称单数.{0,16}动词|动词.{0,16}第三人称单数|三单形式/, category: '语法', rule: '主谓一致' },
  { pattern: /助动词.{0,30}原形/, category: '语法', rule: '助动词与动词原形' },
  { pattern: /搭配|固定短语|惯用短语/, category: '搭配' },
  { pattern: /语法|时态|过去时|现在时|将来时|完成时|进行时|过去式|分词|单复数|名词复数|不可数|冠词|从句|语态|语序|动词原形|不定式|动名词|助动词|介词|谓语|第三人称单数/, category: '语法' },
  { pattern: /词汇|用词|选词|词义|词性|拼写|近义词/, category: '词汇' },
  { pattern: /表达|语气|措辞|更自然|不自然|生硬|地道|简洁|冗余|连贯|歧义/, category: '表达' }
];
const unknown = { category: '未分类' };

export function classify(message) {
  return clues.find(clue => clue.pattern.test(message)) ?? unknown;
}
