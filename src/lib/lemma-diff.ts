export const shownLemma = (title: string, lemma: string) => (lemma.toLowerCase() === title.toLowerCase() ? null : lemma)

export const lemmaDiff = (title: string, from: string, to: string) => {
  const before = shownLemma(title, from)
  const after = shownLemma(title, to)
  return { from: before, to: before !== null && after?.toLowerCase() === before.toLowerCase() ? before : after }
}
