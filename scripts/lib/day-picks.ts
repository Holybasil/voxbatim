import { bare } from "../../shared/shadow.ts"

export const DAY_ROWS_MAX = 3

interface DayPick {
  id: string
  kind: string
  ref: string | null
  title: string | null
  sources: string[]
  answer?: string | null
  questions?: string[]
  slug?: string
  line?: string
  question?: string
  keys?: string[]
  keyTitle?: string | null
}

type DayCandidate = Omit<DayPick, "id">

const keyOf = row => `${row.lemmaKey}#${row.senseNo}`

export const dayPicks = ({ summary, shaky, lineKeysOf, titles }) => {
  const used = new Set<string>()
  const title = key => titles.get(key) ?? key
  const section = (prefix: string, candidates: DayCandidate[]) => {
    const picked: DayPick[] = []
    for (const candidate of candidates) {
      if (picked.length >= DAY_ROWS_MAX) break
      if (candidate.ref && used.has(candidate.ref)) continue
      if (candidate.keys?.length && candidate.keys.every(key => used.has(key))) continue
      if (candidate.ref) used.add(candidate.ref)
      for (const key of candidate.keys ?? []) used.add(key)
      picked.push({ ...candidate, id: `${prefix}${picked.length + 1}` })
    }
    return picked
  }

  const saved = summary.saved.map(keyOf)
  const askedKeys = summary.asked.map(row => lineKeysOf(row.slug, row.sentenceText))
  const explainedKeys = summary.explained.map(row => lineKeysOf(row.slug, row.sentenceText))
  const inAsked = new Set(askedKeys.flat())
  const inExplained = new Set(explainedKeys.flat())
  const shadowWords = summary.shadowed.words.filter(entry => entry.kind !== "unheard")
  const still = shadowWords.find(entry => entry.still > 0 || entry.fixed === 0)
  const expression = (key: string, sources: string[], extra: Partial<DayCandidate> = {}): DayCandidate => ({
    kind: "key",
    ref: key,
    title: title(key),
    sources,
    ...extra,
  })

  const comeBack = section("c", [
    ...summary.review.missedFirst.map(row =>
      expression(keyOf(row), ["missed_review"], { answer: row.answer ?? null, title: row.display }),
    ),
    ...(summary.practice.byKey ?? []).filter(row => row.wrong > 0).map(row => expression(row.key, ["wrong_practice"])),
    ...saved.filter(key => shaky.has(key)).map(key => expression(key, ["shaky"])),
    ...saved.filter(key => inAsked.has(key)).map(key => expression(key, ["saved", "asked"])),
    ...saved.filter(key => inExplained.has(key)).map(key => expression(key, ["saved", "explained"])),
  ])
  for (const item of comeBack) {
    const questions = summary.asked.filter((_, i) => askedKeys[i].includes(item.ref)).map(row => row.question)
    if (questions.length) item.questions = questions
  }
  if (comeBack.length < DAY_ROWS_MAX && still && !used.has(bare(still.word))) {
    used.add(bare(still.word))
    comeBack.push({
      kind: "word",
      ref: bare(still.word),
      title: still.word,
      sources: ["still_shadowing"],
      id: `c${comeBack.length + 1}`,
    })
  }

  const gotIt = section("g", [
    ...(summary.review.learnedKeys ?? []).map(key => expression(key, ["learned"])),
    ...(summary.practice.byKey ?? []).filter(row => row.right > 0).map(row => expression(row.key, ["right_practice"])),
    ...shadowWords
      .filter(entry => entry.fixed > 0)
      .map(entry => ({ kind: "word", ref: bare(entry.word), title: entry.word, sources: ["fixed_shadowing"] })),
  ])

  const asked = new Set(summary.asked.map(row => `${row.slug}\u0000${row.sentenceText}`))
  const remember = section("r", [
    ...summary.asked.map((row, i) => ({
      kind: "question",
      ref: null,
      title: null,
      sources: ["asked"],
      slug: row.slug,
      line: row.sentenceText,
      question: row.question,
      keys: askedKeys[i],
      keyTitle: askedKeys[i][0] ? title(askedKeys[i][0]) : null,
    })),
    ...summary.explained
      .map((row, i) => ({ row, keys: explainedKeys[i] }))
      .filter(({ row }) => !asked.has(`${row.slug}\u0000${row.sentenceText}`))
      .map(({ row, keys }) => ({
        kind: "line",
        ref: null,
        title: null,
        sources: ["explained"],
        slug: row.slug,
        line: row.sentenceText,
        keys,
        keyTitle: keys[0] ? title(keys[0]) : null,
      })),
    ...saved.map(key => expression(key, ["saved"])),
  ])

  return { comeBack, gotIt, remember }
}
