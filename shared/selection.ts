export type UnitKind = "sentence" | "selection"

/**
 * Collapse whitespace and trim. Runs once, at capture — what gets stored is already normalized, so
 * the dedupe key never has to normalize again.
 *
 * `\s` covers the non-breaking space, which matters: double-tapping a word on iOS regularly drags
 * one in along with the word.
 */
export const normalizeSelectedText = (raw: string) => raw.replace(/\s+/g, " ").trim()

/** A selection that covers its whole host sentence is a sentence unit, not a selection unit. */
export const deriveKind = (selectedText: string, sentenceText: string): UnitKind =>
  normalizeSelectedText(selectedText) === normalizeSelectedText(sentenceText) ? "sentence" : "selection"

/**
 * Whether a selection belongs to this sentence at all.
 *
 * This is what rejects a selection spanning two caption rows and a selection that landed in the
 * Chinese translation under the row. Both have to be rejected before a unit is built: the analysis needs
 * the host sentence to actually contain the expression it is asked to explain.
 */
export const isWithinSentence = (selectedText: string, sentenceText: string) => {
  const selected = normalizeSelectedText(selectedText)
  if (selected === "") return false
  return normalizeSelectedText(sentenceText).includes(selected)
}
