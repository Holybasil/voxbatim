import { SAYABLE, bare, cutOffAtEnd, darkOf, displayWord } from "../../shared/shadow.ts"
import { addDayKey, lineKey } from "./mentor-candidates.ts"

export const SHADOW_WEEKS_BACK = 4
export const SHADOW_CANDIDATES = 6
export const SHADOW_WORDS_MAX = 3
export const SHADOW_LINES_MAX = 3
export const SHORT_LINE_SECONDS = 10
export const LINE_WORDS_MIN = 5
export const LINE_SECONDS_MIN = 1.5
export const LINE_WORDS_PER_SECOND_MAX = 5.5
export const WATCHED_WORDS = 12

const KIND_ORDER = ["dropped", "ending", "sound", "unheard", "unclear"]

const usable = rows => rows.filter(row => !cutOffAtEnd(row.words)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

const tallyShadow = rows => {
  const takes = usable(rows)
  const tallies = new Map()
  const lines = new Map()
  const best = new Map()
  takes.forEach((row, order) => {
    const dark = darkOf(row)
    const key = lineKey(row.slug, row.sentence)
    lines.set(key, [...(lines.get(key) ?? []), { row, dark }])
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
        hits: new Map(),
        fixed: 0,
        still: 0,
      }
      tallies.set(key, tally)
      tally.takes += 1
      if (!dark[i]) return
      tally.dark += 1
      const hitKey = `${dark[i].kind}\u0000${dark[i].sound ?? ""}`
      tally.hits.set(hitKey, { count: (tally.hits.get(hitKey)?.count ?? 0) + 1, last: dark[i], order })
    })
  })
  for (const group of lines.values()) {
    if (group.length < 2) continue
    const stillDark = new Map()
    for (const { row, dark } of group)
      row.words.forEach((word, i) => {
        if (dark[i]) stillDark.set(bare(word.text), false)
      })
    const last = group.at(-1)
    last.row.words.forEach((word, i) => {
      if (last.dark[i]) stillDark.set(bare(word.text), true)
    })
    for (const [key, still] of stillDark) {
      if (still) tallies.get(key).still += 1
      else tallies.get(key).fixed += 1
    }
  }
  return {
    lines: lines.size,
    takes: takes.length,
    lineDays: best.size,
    clean: [...best.values()].filter(entry => entry.clean).length,
    tallies,
  }
}

const mostCommon = hits =>
  [...hits.values()].sort(
    (a, b) =>
      b.count - a.count || KIND_ORDER.indexOf(a.last.kind) - KIND_ORDER.indexOf(b.last.kind) || b.order - a.order,
  )[0].last

const digestOf = ({ lines, takes, lineDays, clean, tallies }) => ({
  lines,
  takes,
  lineDays,
  clean,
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
})

export const digestShadow = rows => digestOf(tallyShadow(rows))

export const weekShadow = ({ rows, week, named }) => {
  const between = (start, end) => rows.filter(row => row.day >= start && row.day <= end)
  const now = tallyShadow(between(week.start, week.end))
  const earlier = Array.from({ length: SHADOW_WEEKS_BACK }, (_, back) => {
    const start = addDayKey(week.start, -7 * (back + 1))
    return { start, tallies: tallyShadow(between(start, addDayKey(week.end, -7 * (back + 1)))).tallies }
  })
  const digest = digestOf(now)
  const countIn = (tallies, word) => {
    const tally = tallies.get(bare(word))
    return tally ? { takes: tally.takes, dark: tally.dark } : null
  }
  const watched = [...new Set([...named, ...digest.words.slice(0, WATCHED_WORDS).map(entry => entry.word)])]
  return {
    now: digest,
    before: watched
      .map(word => ({
        word,
        named: named.includes(word),
        now: countIn(now.tallies, word),
        weeks: earlier.flatMap(({ start, tallies }) => {
          const count = countIn(tallies, word)
          return count ? [{ start, ...count }] : []
        }),
      }))
      .filter(entry => entry.named || entry.weeks.length > 0),
  }
}

const tokensOf = text => text.split(/\s+/).filter(Boolean)

export const pickLines = ({ word, rows, library, shadowed, translationOf }) => {
  const wordKey = bare(word)
  const inLibrary = new Set(library.map(line => lineKey(line.slug, line.text)))
  const own = usable(rows)
    .reverse()
    .find(
      row =>
        inLibrary.has(lineKey(row.slug, row.sentence)) &&
        row.words.some(entry => !entry.lit && bare(entry.text) === wordKey),
    )
  const picked = own ? [{ slug: own.slug, text: own.sentence }] : []
  const taken = new Set(picked.map(line => lineKey(line.slug, line.text)))
  const fresh = library
    .filter(line => {
      const key = lineKey(line.slug, line.text)
      const tokens = tokensOf(line.text)
      if (taken.has(key) || shadowed.has(key) || tokens.length < LINE_WORDS_MIN) return false
      if (line.seconds < LINE_SECONDS_MIN || tokens.length / line.seconds > LINE_WORDS_PER_SECOND_MAX) return false
      if (!tokens.some(token => bare(token) === wordKey)) return false
      taken.add(key)
      return true
    })
    .sort(
      (a, b) =>
        Number(a.seconds > SHORT_LINE_SECONDS) - Number(b.seconds > SHORT_LINE_SECONDS) ||
        a.seconds - b.seconds ||
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0) ||
        (a.text < b.text ? -1 : 1),
    )
  const slugs = new Set(picked.map(line => line.slug))
  for (const line of fresh) {
    if (picked.length >= SHADOW_LINES_MAX) break
    if (slugs.has(line.slug)) continue
    slugs.add(line.slug)
    picked.push(line)
  }
  for (const line of fresh) {
    if (picked.length >= SHADOW_LINES_MAX) break
    if (!picked.includes(line)) picked.push(line)
  }
  return picked.map(line => ({ slug: line.slug, sentence: line.text, zh: translationOf(line.slug, line.text) }))
}

type DigestWord = ReturnType<typeof digestOf>["words"][number]

export const shadowCandidates = ({ digest, rows, library, shadowed, translationOf }) => {
  const candidates: (DigestWord & { lines: ReturnType<typeof pickLines> })[] = []
  for (const entry of digest.words) {
    if (candidates.length >= SHADOW_CANDIDATES) break
    if (entry.kind === "unheard" || !SAYABLE.test(entry.word)) continue
    const lines = pickLines({ word: entry.word, rows, library, shadowed, translationOf })
    if (lines.length > 0) candidates.push({ ...entry, lines })
  }
  return candidates
}
