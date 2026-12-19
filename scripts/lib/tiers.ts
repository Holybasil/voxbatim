export const LEARNED_AFTER_DAYS = 21

export const TIER_RANK = { shaky: 0, sticking: 1, learned: 2 }

export const cardKey = (lemmaKey, senseNo) => `${lemmaKey}\u0000${senseNo}`

export const tierOf = intervalDays =>
  intervalDays < 1 ? "shaky" : intervalDays <= LEARNED_AFTER_DAYS ? "sticking" : "learned"

export const liveTiers = (cards, units) => {
  const live = new Set(units.map(unit => cardKey(unit.lemmaKey, unit.senseNo)))
  return new Map<string, ReturnType<typeof tierOf>>(
    cards
      .filter(card => !card.suspended && live.has(cardKey(card.lemmaKey, card.senseNo)))
      .map(card => [cardKey(card.lemmaKey, card.senseNo), tierOf(card.intervalDays)]),
  )
}
