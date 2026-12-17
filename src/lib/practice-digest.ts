export interface DigestAttempt {
  item: string
  type: "meaning" | "cloze" | "contrast" | "fill"
  span: string
  sentence: string
  answered: string
  expected: string
  correct: boolean
}

export interface PracticeDigest {
  text: string
  right: number
  total: number
}

export const digestLabel = (digest: Pick<PracticeDigest, "right" | "total">) =>
  `today’s practice (${digest.right} of ${digest.total} right)`

const attemptLine = (attempt: DigestAttempt) => {
  const verdict = attempt.correct ? "right" : `wrong (expected “${attempt.expected}”)`
  const ask =
    attempt.type === "meaning"
      ? `meaning of “${attempt.span}”`
      : attempt.type === "contrast" || attempt.type === "fill"
        ? `which expression fits the blank (it was “${attempt.span}”)`
        : `fill in “${attempt.span}”`
  return `  - ${ask} in “${attempt.sentence}”: answered “${attempt.answered}”, ${verdict}`
}

export const practiceDigest = (attempts: readonly DigestAttempt[]): PracticeDigest | null => {
  if (attempts.length === 0) return null
  const byItem = new Map<string, DigestAttempt[]>()
  for (const attempt of [...attempts].reverse())
    byItem.set(attempt.item, [...(byItem.get(attempt.item) ?? []), attempt])
  const blocks = [...byItem].map(([item, list]) => {
    const right = list.filter(attempt => attempt.correct).length
    return [`- ${item}: ${right} of ${list.length} right`, ...list.map(attemptLine)].join("\n")
  })
  const right = attempts.filter(attempt => attempt.correct).length
  const latest = attempts[attempts.length - 1].item
  return { text: [`practised most recently: ${latest}`, ...blocks].join("\n"), right, total: attempts.length }
}
