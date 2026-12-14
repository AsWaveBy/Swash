const commonWords = [
  'help', 'hear', 'hello', 'hope', 'have', 'happy', 'happen', 'know', 'like', 'love', 'look', 'learn', 'let',
  'tell', 'think', 'thank', 'take', 'talk', 'try', 'write', 'want', 'wonder', 'work', 'would', 'see', 'say', 'share',
  'feel', 'find', 'friend', 'give', 'going', 'good', 'great', 'make', 'meet', 'mean', 'need', 'people', 'really',
  'remember', 'recently', 'something', 'together', 'understand', 'very', 'well', 'because', 'before', 'after', 'about',
  'important', 'interesting', 'different', 'example', 'helpful', 'language', 'wonderful', 'world'
];
const levelWords = {
  simple: ['school', 'enjoy', 'better', 'always', 'again', 'also'],
  natural: ['appreciate', 'atmosphere', 'beautiful', 'certainly', 'consider', 'delighted', 'especially', 'experience', 'familiar', 'fortunately', 'genuine', 'immediately', 'meaningful', 'naturally', 'opportunity', 'perspective', 'probably', 'recommend', 'surprisingly', 'thoughtful'],
  advanced: ['acknowledge', 'admittedly', 'compelling', 'consequently', 'considerable', 'distinctive', 'eloquently', 'fundamentally', 'furthermore', 'inevitably', 'insightful', 'nevertheless', 'profoundly', 'remarkably', 'significant', 'subsequently', 'ultimately']
};
const contextVerbs = [
  { pattern: /(?:would love to|want to|can you|could you)\s+\w*$/i, words: ['hear', 'help', 'know', 'see', 'tell', 'learn', 'share', 'meet', 'talk'] },
  { pattern: /(?:i|we)\s+\w*$/i, words: ['hope', 'have', 'think', 'would', 'want', 'feel', 'remember'] },
  { pattern: /(?:very|really)\s+\w*$/i, words: ['happy', 'helpful', 'good', 'important', 'interesting'] }
];

function rankedCandidates(value, level) {
  const contextual = contextVerbs.find(rule => rule.pattern.test(value));
  return [...(contextual ? contextual.words : []), ...commonWords, ...(levelWords[level] || levelWords.natural)]
    .filter((word, index, list) => list.indexOf(word) === index);
}

export function getWordSuggestion(value, level = 'natural') {
  const match = value.match(/([A-Za-z][A-Za-z'-]{1,})$/);
  if (!match) return '';
  const typed = match[1].toLowerCase();
  const word = rankedCandidates(value, level).find(candidate => candidate.startsWith(typed) && candidate !== typed);
  return word ? word.slice(typed.length) : '';
}
