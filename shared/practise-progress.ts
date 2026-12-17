import { type ShadowRow, bare, cutOffAtEnd, darkOf } from "./shadow.ts"

export const lessonDone = (questionIds: readonly string[], answeredIds: ReadonlySet<string>) =>
  questionIds.length > 0 && questionIds.every(id => answeredIds.has(id))

export const shadowWordDone = (word: string, takesAfter: readonly ShadowRow[]) => {
  const key = bare(word)
  return takesAfter.some(take => {
    if (cutOffAtEnd(take.words)) return false
    const dark = darkOf(take)
    return take.words.some(
      (entry, i) => !entry.filler && entry.learner !== null && bare(entry.text) === key && dark[i] === null,
    )
  })
}
