export const FILL_OPTIONS = 4

export const answeredType = <T extends string>(type: T, answer: unknown): T | "fill" =>
  type === "cloze" && Number.isInteger((answer as { choice?: unknown } | null)?.choice) ? "fill" : type

export const placeAnswer = (
  correct: string,
  kept: readonly { text: string; whyWrong: string | null }[],
  answer: number,
) => {
  const options = kept.map(item => item.text)
  const whyWrong = kept.map(item => item.whyWrong)
  options.splice(answer, 0, correct)
  whyWrong.splice(answer, 0, null)
  return { options, answer, whyWrong }
}
