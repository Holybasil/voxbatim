import {
  type Classified,
  type HintKind,
  type ShadowRow,
  bare,
  cutOffAtEnd,
  darkOf,
  displayWord,
} from "../../shared/shadow.ts"

export interface DigestWord {
  word: string
  takes: number
  dark: number
  kind: HintKind
  sound: string | null
  say: string | null
  said: string | null
  fixed: number
  still: number
}

export interface ShadowDigest {
  lines: number
  takes: number
  lineDays: number
  clean: number
  words: DigestWord[]
}

const KIND_ORDER: readonly HintKind[] = ["dropped", "ending", "sound", "unheard", "unclear"]

const lineKey = (slug: string, text: string) => `${slug}\u0000${text}`

interface Hit {
  count: number
  last: Classified
  order: number
}

interface Tally {
  word: string
  takes: number
  dark: number
  hits: Map<string, Hit>
  fixed: number
  still: number
}

interface Take {
  row: ShadowRow
  dark: (Classified | null)[]
}

const counted = (rows: readonly ShadowRow[]) =>
  rows.filter(row => !cutOffAtEnd(row.words)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

const groupTakes = (rows: readonly ShadowRow[]) => {
  const takes = counted(rows).map((row): Take => ({ row, dark: darkOf(row) }))
  const lines = new Map<string, Take[]>()
  for (const take of takes) {
    const key = lineKey(take.row.slug, take.row.sentence)
    lines.set(key, [...(lines.get(key) ?? []), take])
  }
  return { takes, lines }
}

const stillDarkOf = (group: readonly Take[]) => {
  const stillDark = new Map<string, { word: string; still: boolean }>()
  for (const { row, dark } of group)
    row.words.forEach((word, i) => {
      if (dark[i]) stillDark.set(bare(word.text), { word: displayWord(word.text), still: false })
    })
  const last = group[group.length - 1]
  last.row.words.forEach((word, i) => {
    if (last.dark[i]) stillDark.set(bare(word.text), { word: displayWord(word.text), still: true })
  })
  return stillDark
}

export const digestShadow = (rows: readonly ShadowRow[]): ShadowDigest => {
  const { takes, lines } = groupTakes(rows)
  const tallies = new Map<string, Tally>()
  const best = new Map<string, { score: number; clean: boolean }>()
  takes.forEach(({ row, dark }, order) => {
    const key = lineKey(row.slug, row.sentence)
    const dayKey = `${row.day}\u0000${key}`
    const held = best.get(dayKey)
    if (!held || row.score >= held.score)
      best.set(dayKey, { score: row.score, clean: dark.every(entry => entry === null) })
    row.words.forEach((word, i) => {
      const key = bare(word.text)
      if (word.filler || !word.learner || !key) return
      const tally = tallies.get(key) ?? {
        word: displayWord(word.text),
        takes: 0,
        dark: 0,
        hits: new Map<string, Hit>(),
        fixed: 0,
        still: 0,
      }
      tallies.set(key, tally)
      tally.takes += 1
      const hit = dark[i]
      if (!hit) return
      tally.dark += 1
      const hitKey = `${hit.kind}\u0000${hit.sound ?? ""}`
      tally.hits.set(hitKey, { count: (tally.hits.get(hitKey)?.count ?? 0) + 1, last: hit, order })
    })
  })
  for (const group of lines.values()) {
    if (group.length < 2) continue
    for (const [key, { still }] of stillDarkOf(group)) {
      const tally = tallies.get(key)
      if (!tally) continue
      if (still) tally.still += 1
      else tally.fixed += 1
    }
  }
  const mostCommon = (hits: Map<string, Hit>) =>
    [...hits.values()].sort(
      (a, b) =>
        b.count - a.count || KIND_ORDER.indexOf(a.last.kind) - KIND_ORDER.indexOf(b.last.kind) || b.order - a.order,
    )[0].last
  return {
    lines: lines.size,
    takes: takes.length,
    lineDays: best.size,
    clean: [...best.values()].filter(entry => entry.clean).length,
    words: [...tallies.values()]
      .filter(tally => tally.dark > 0)
      .sort((a, b) => b.dark - a.dark || b.takes - a.takes || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
      .map(tally => {
        const { kind, sound, say, said } = mostCommon(tally.hits)
        return {
          word: tally.word,
          takes: tally.takes,
          dark: tally.dark,
          kind,
          sound,
          say,
          said,
          fixed: tally.fixed,
          still: tally.still,
        }
      }),
  }
}

export const SHADOWING_DAYS = 14
const WORDS_SHOWN = 8
const LEFT_OUT_SHOWN = 6

const KIND_TEXT: Record<Exclude<HintKind, "unheard">, (entry: DigestWord) => string> = {
  dropped: entry => `the syllable “${entry.sound}” dropped: came out as “${entry.said}” for “${entry.say}”`,
  ending: entry => `the “${entry.sound}” at the end not sounded in “${entry.say}”`,
  sound: entry => `the “${entry.sound}” not clear in “${entry.say}”`,
  unclear: entry =>
    entry.say ? `not clear overall (“${entry.say}”), no single sound stands out` : "not clear overall",
}

const wordLine = (entry: DigestWord) =>
  `- ${entry.word}: ${entry.dark} of ${entry.takes} takes not read well — ${KIND_TEXT[entry.kind === "unheard" ? "unclear" : entry.kind](entry)}` +
  (entry.fixed ? `; a later take of the same line got it right in ${entry.fixed} line(s)` : "") +
  (entry.still ? `; still off at the last take in ${entry.still} line(s)` : "")

const wordLines = (digest: ShadowDigest, when: string, held: boolean) => {
  const unclear = digest.words.filter(entry => entry.kind !== "unheard")
  const leftOut = digest.words.filter(entry => entry.kind === "unheard")
  return [
    ...(unclear.length
      ? [`words not read well${when}, most often first:`, ...unclear.slice(0, WORDS_SHOWN).map(wordLine)]
      : [held ? `no other word to show${when}` : `no word stood out as not read well${when}`]),
    ...(leftOut.length
      ? [
          `words left out in some takes${when}: ` +
            leftOut
              .slice(0, LEFT_OUT_SHOWN)
              .map(entry => `${entry.word} (${entry.dark} of ${entry.takes})`)
              .join(", "),
        ]
      : []),
  ]
}

interface ReadLine {
  sentence: string
  at: string
  takes: number
  last: string[]
  fixed: string[]
}

export const lastTakeAt = (rows: readonly ShadowRow[]) => counted(rows).at(-1)?.at ?? null

export const readLines = (rows: readonly ShadowRow[]): ReadLine[] =>
  [...groupTakes(rows).lines.values()]
    .map(group => {
      const outcome = [...stillDarkOf(group).values()]
      const { row } = group[group.length - 1]
      return {
        sentence: row.sentence,
        at: row.at,
        takes: group.length,
        last: outcome.filter(entry => entry.still).map(entry => entry.word),
        fixed: outcome.filter(entry => !entry.still).map(entry => entry.word),
      }
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

interface CardLine {
  word: string
  slug: string
  sentence: string
}

interface CardPractice {
  word: string
  lines: number
  takes: number
  dark: number
  at: string
}

export const cardPractice = (rows: readonly ShadowRow[], cards: readonly CardLine[]): CardPractice[] => {
  const practice = new Map<string, CardPractice>()
  const seen = new Set<string>()
  for (const [key, group] of groupTakes(rows).lines)
    for (const card of cards) {
      const word = bare(card.word)
      if (lineKey(card.slug, card.sentence) !== key || seen.has(`${word}\u0000${key}`)) continue
      seen.add(`${word}\u0000${key}`)
      const at = group[group.length - 1].row.at
      const held = practice.get(word) ?? { word: displayWord(card.word), lines: 0, takes: 0, dark: 0, at }
      const dark = group.filter(({ row, dark }) => row.words.some((entry, i) => dark[i] && bare(entry.text) === word))
      practice.set(word, {
        ...held,
        lines: held.lines + 1,
        takes: held.takes + group.length,
        dark: held.dark + dark.length,
        at: Date.parse(at) > Date.parse(held.at) ? at : held.at,
      })
    }
  return [...practice.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

const LINES_SHOWN = 8

const readLineText = (line: ReadLine) =>
  `- “${line.sentence}”: ${line.takes} takes` +
  (line.last.length ? `; not clear in the last take: ${line.last.join(", ")}` : "; every word clear in the last take") +
  (line.fixed.length ? `; got right by the last take: ${line.fixed.join(", ")}` : "")

interface ShadowToday {
  digest: ShadowDigest
  lines: readonly ReadLine[]
  cards: readonly CardPractice[]
  minutesAgo: number | null
}

const todayLines = ({ digest, lines, cards, minutesAgo }: ShadowToday, held: boolean) =>
  digest.takes === 0
    ? [
        `today: nothing read aloud yet${minutesAgo === null ? "" : `; the last take ${minutesAgo} minutes before this message`}`,
      ]
    : [
        `today: ${digest.lines} lines (${digest.takes} takes)` +
          (minutesAgo === null ? "" : `, the last take ${minutesAgo} minutes before this message`),
        `best take of a line today with every word clear: ${digest.clean} of ${digest.lineDays}`,
        ...(cards.length
          ? [
              "words practised today from a Shadowing card (each one the reader picked to work on), latest first:",
              ...cards.map(
                card => `- ${card.word}: ${card.lines} lines, ${card.takes} takes, not clear in ${card.dark} of them`,
              ),
            ]
          : []),
        ...(lines.length ? ["lines read today, latest first:", ...lines.slice(0, LINES_SHOWN).map(readLineText)] : []),
        ...wordLines(digest, " today", held),
      ]

export const shadowingText = (
  digest: ShadowDigest,
  today: ShadowToday,
  hides: (text: string) => boolean = () => false,
) => {
  if (digest.takes === 0) return null
  const words = digest.words.filter(entry => !hides(entry.word))
  const todayWords = today.digest.words.filter(entry => !hides(entry.word))
  const lines = today.lines.filter(line => !hides(line.sentence))
  const cards = today.cards.filter(card => !hides(card.word))
  const heldAll = digest.words.length - words.length
  const heldToday =
    today.digest.words.length -
    todayWords.length +
    today.lines.length -
    lines.length +
    today.cards.length -
    cards.length
  const [latestCard] = today.cards
  const [latestLine] = today.lines
  const readAfter = latestCard && latestLine && Date.parse(latestLine.at) > Date.parse(latestCard.at)
  return [
    ...(latestCard
      ? [
          hides(latestCard.word)
            ? "the Shadowing card word practised most recently is held back until today's review cards are answered"
            : readAfter
              ? `the Shadowing card word practised most recently: ${latestCard.word} (other lines were read aloud after it)`
              : `the word they practised most recently: ${latestCard.word} (a Shadowing card word; when they ask about the word they just practised, it is this one)`,
        ]
      : []),
    ...todayLines({ ...today, digest: { ...today.digest, words: todayWords }, lines, cards }, heldToday > 0),
    `Lines read aloud after the original in the last ${SHADOWING_DAYS} days: ${digest.lines} (${digest.takes} takes)`,
    `best take of a line each day with every word clear: ${digest.clean} of ${digest.lineDays}`,
    ...wordLines({ ...digest, words }, "", heldAll > 0),
    ...(heldAll + heldToday ? ["some words or lines held back until today's review cards are answered"] : []),
  ].join("\n")
}
