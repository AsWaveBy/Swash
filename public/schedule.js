export function cardStatus(card, now) {
  if (card.mastered) return 'mastered';
  return card.dueAt > now ? 'scheduled' : 'due';
}
