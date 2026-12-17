import ipa from "./ipa.json" with { type: "json" }

const IPA_OF: Readonly<Record<string, string>> = ipa.phonemes
const PAIRS: Readonly<Record<string, string>> = ipa.pairs
const VOWELS: ReadonlySet<string> = new Set(ipa.vowels)
const SPLIT_BEFORE_VOWEL: ReadonlySet<string> = new Set(ipa.splitBeforeVowel)
const RESPELL: Readonly<Record<string, string>> = ipa.respell.phonemes
const RESPELL_PAIRS: Readonly<Record<string, string>> = ipa.respell.pairs
const SYLLABLE_FINAL: Readonly<Record<string, string>> = ipa.respell.syllableFinal
const SYLLABLE_INITIAL: Readonly<Record<string, string>> = ipa.respell.syllableInitial
const CLOSED_BY: Readonly<Record<string, string>> = ipa.respell.closedBy

export const PHONETIC = /[ɪʊɹæʌɔɑɛɝɚʃʒθðŋː]|\/[^/\s]{1,12}\//

export interface AssessedPhoneme {
  phoneme: string
  accuracy: number
  spoken?: string
}

export const SAYABLE = /^[a-z]+(?:['-][a-z]+)*$/

export interface IpaUnit {
  ipa: string
  from: number
  to: number
}

export interface Span {
  from: number
  to: number
  accuracy: number | null
}

const ipaUnits = (names: readonly string[], offset: number): IpaUnit[] => {
  const units: IpaUnit[] = []
  for (let at = 0; at < names.length; at++) {
    const key = `${names[at]} ${names[at + 1]}`
    const pair = SPLIT_BEFORE_VOWEL.has(key) && VOWELS.has(names[at + 2]) ? undefined : PAIRS[key]
    units.push({ ipa: pair ?? IPA_OF[names[at]] ?? names[at], from: offset + at, to: offset + at + (pair ? 2 : 1) })
    if (pair) at++
  }
  return units
}

export const spansOf = (count: number, syllables: readonly { phonemes: number; accuracy: number | null }[]): Span[] => {
  const total = syllables.reduce((sum, syllable) => sum + syllable.phonemes, 0)
  if (syllables.length === 0 || total !== count) return [{ from: 0, to: count, accuracy: null }]
  let from = 0
  return syllables.map(syllable => {
    const span = { from, to: from + syllable.phonemes, accuracy: syllable.accuracy }
    from = span.to
    return span
  })
}

export const piecesOf = (names: readonly string[], spans: readonly Span[]) =>
  spans.map(span => ipaUnits(names.slice(span.from, span.to), span.from))

export const respellPiece = (names: readonly string[], units: readonly IpaUnit[]): IpaUnit[] => {
  let closing = ""
  const spelled = units.map((unit, i) => {
    const key = names.slice(unit.from, unit.to).join(" ")
    const last = i === units.length - 1
    const text =
      RESPELL_PAIRS[key] ??
      (last ? SYLLABLE_FINAL[key] : undefined) ??
      (i === 0 ? SYLLABLE_INITIAL[key] : undefined) ??
      RESPELL[key] ??
      key
    if (!last && i > 0 && CLOSED_BY[key]) closing = CLOSED_BY[key]
    return { ...unit, ipa: text }
  })
  const end = spelled.length - 1
  if (closing) spelled[end] = { ...spelled[end], ipa: spelled[end].ipa + closing }
  return spelled
}

export const pieceText = (units: readonly IpaUnit[]) => units.map(unit => unit.ipa).join("")

export const joined = (pieces: readonly IpaUnit[][], skip = -1) =>
  pieces
    .filter((_, index) => index !== skip)
    .map(pieceText)
    .join("·")

export const syllableCounts = (names: readonly string[], syllables: readonly string[]): number[] | null => {
  const counts: number[] = []
  let at = 0
  for (const syllable of syllables) {
    let built = ""
    let taken = 0
    while (at < names.length && built.length < syllable.length) {
      built += names[at]
      at++
      taken++
    }
    if (built !== syllable) return null
    counts.push(taken)
  }
  return at === names.length ? counts : null
}

export const DARK_BELOW = 60

const DARK_GAP = 30

export interface ShadowWordScore {
  accuracy: number
  error: string
  phonemes: AssessedPhoneme[]
}

export interface ShadowWord {
  text: string
  filler: boolean
  learner: ShadowWordScore | null
  original: ShadowWordScore | null
  lit: boolean
}

export const bare = (word: string) =>
  word
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9']/g, "")

export const fallsShort = (learner: number, original: number) => learner < DARK_BELOW && original - learner >= DARK_GAP

export const cutOffAtEnd = (words: readonly ShadowWord[]) => {
  const counted = words.filter(word => !word.filler && word.learner !== null)
  const tail = counted.slice(-Math.max(3, Math.ceil(0.2 * counted.length)))
  return (
    tail.length > 0 && tail.every(word => word.learner?.error === "Omission" && word.original?.error !== "Omission")
  )
}

const SILENT_BELOW = 10

export type HintKind = "dropped" | "ending" | "sound" | "unheard" | "unclear"

interface ClassifyInput {
  error: string
  phonemes: readonly AssessedPhoneme[]
  original: readonly AssessedPhoneme[] | null
  syllables: readonly { grapheme: string | null; phonemes: number; accuracy: number }[]
}

export interface Classified {
  kind: HintKind
  syllable: number | null
  phoneme: number | null
  sound: string | null
  said: string | null
  say: string | null
}

const NOTHING = { syllable: null, phoneme: null, sound: null, said: null, say: null }

export const classify = ({ error, phonemes, original, syllables }: ClassifyInput): Classified => {
  if (error === "Omission" || phonemes.length === 0) return { kind: "unheard", ...NOTHING }
  const names = phonemes.map(entry => entry.phoneme)
  const spans = spansOf(names.length, syllables)
  const pieces = piecesOf(names, spans)
  const say = joined(pieces)
  const against =
    original && original.length === names.length && original.every((entry, i) => entry.phoneme === names[i])
      ? original
      : null
  const shortAt = against
    ? phonemes.flatMap((entry, i) => (fallsShort(entry.accuracy, against[i].accuracy) ? [i] : []))
    : []
  if (!against || shortAt.length === 0) return { kind: "unclear", ...NOTHING, say }

  const gap = (i: number) => against[i].accuracy - phonemes[i].accuracy
  const widest = (indexes: number[]) => indexes.reduce((best, i) => (gap(i) > gap(best) ? i : best))
  const unitOf = (i: number) => pieces.flat().find(unit => i >= unit.from && i < unit.to)?.ipa ?? names[i]
  const last = names.length - 1
  if (shortAt.length === 1 && shortAt[0] === last)
    return { kind: "ending", syllable: spans.length - 1, phoneme: last, sound: unitOf(last), said: null, say }

  const swallowed = (i: number) => {
    const spoken = phonemes[i].spoken
    if (!spoken) return phonemes[i].accuracy < SILENT_BELOW
    return !VOWELS.has(spoken) || spoken === names[i - 1] || spoken === names[i + 1]
  }
  const holding = spans
    .map((span, index) => {
      const mine = shortAt.filter(i => i >= span.from && i < span.to)
      const vowels = mine.filter(i => VOWELS.has(names[i]))
      return {
        span,
        index,
        short: mine,
        vowel: vowels.length ? Math.min(...vowels.map(i => phonemes[i].accuracy)) : null,
        swallowed: vowels.some(swallowed),
      }
    })
    .filter(entry => entry.short.length > 0)
  const pool =
    [holding.filter(entry => entry.swallowed), holding.filter(entry => entry.vowel !== null), holding].find(
      entries => entries.length > 0,
    ) ?? holding
  const chosen = pool.reduce((best, entry) => {
    if (entry.vowel !== best.vowel) return (entry.vowel ?? Infinity) < (best.vowel ?? Infinity) ? entry : best
    const mine = entry.span.accuracy ?? 0
    const theirs = best.span.accuracy ?? 0
    if (mine !== theirs) return mine < theirs ? entry : best
    return gap(widest(entry.short)) > gap(widest(best.short)) ? entry : best
  })

  if (spans.length > 1 && chosen.swallowed)
    return {
      kind: "dropped",
      syllable: chosen.index,
      phoneme: null,
      sound: joined([pieces[chosen.index]]),
      said: joined(pieces, chosen.index),
      say,
    }
  const worst = widest(chosen.short)
  return { kind: "sound", syllable: chosen.index, phoneme: worst, sound: unitOf(worst), said: null, say }
}

export interface ShadowRawWord {
  Word?: string
  ErrorType?: string
  Phonemes?: { Phoneme?: string; AccuracyScore?: number; NBestPhonemes?: { Phoneme?: string; Score?: number }[] }[]
  Syllables?: { Syllable?: string; Grapheme?: string; AccuracyScore?: number }[]
}

export interface ShadowRow {
  day: string
  at: string
  slug: string
  sentence: string
  score: number
  words: ShadowWord[]
  rawWords: ShadowRawWord[] | null
}

export const displayWord = (text: string) =>
  text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")

const sameTake = (word: ShadowWord, raw: ShadowRawWord) => {
  const theirs = Array.isArray(raw.Phonemes) ? raw.Phonemes : []
  const mine = word.learner?.phonemes ?? []
  return (
    bare(String(raw.Word ?? "")) === bare(word.text) &&
    theirs.length === mine.length &&
    theirs.every((entry, i) => entry?.Phoneme === mine[i].phoneme && entry?.AccuracyScore === mine[i].accuracy)
  )
}

const rawFor = (words: readonly ShadowWord[], rawWords: readonly ShadowRawWord[] | null) => {
  const found: (ShadowRawWord | null)[] = words.map(() => null)
  if (!Array.isArray(rawWords)) return found
  let from = 0
  words.forEach((word, i) => {
    if (!word.learner || word.learner.phonemes.length === 0) return
    const at = rawWords.findIndex((raw, j) => j >= from && sameTake(word, raw))
    if (at === -1) return
    found[i] = rawWords[at]
    from = at + 1
  })
  return found
}

const inputOf = (word: ShadowWord, raw: ShadowRawWord | null): ClassifyInput => {
  const learner = word.learner!
  const names = learner.phonemes.map(entry => entry.phoneme)
  const rawSyllables = Array.isArray(raw?.Syllables) ? raw.Syllables : []
  const counts = syllableCounts(
    names,
    rawSyllables.map(syllable => String(syllable?.Syllable ?? "")),
  )
  return {
    error: learner.error,
    phonemes: learner.phonemes.map((entry, i) => {
      const spoken = raw?.Phonemes?.[i]?.NBestPhonemes?.[0]?.Phoneme
      return { phoneme: entry.phoneme, accuracy: entry.accuracy, ...(spoken ? { spoken } : {}) }
    }),
    original: word.original && word.original.error !== "Omission" ? word.original.phonemes : null,
    syllables: counts
      ? counts.map((phonemes, i) => ({
          grapheme: rawSyllables[i].Grapheme ?? null,
          phonemes,
          accuracy: Number(rawSyllables[i].AccuracyScore ?? 0),
        }))
      : [],
  }
}

const STOPS: ReadonlySet<string> = new Set(["t", "d", "p", "b", "k", "g"])

export const unreleasedStop = (classified: Classified, nextWord: string | undefined) => {
  const next = nextWord === undefined ? "" : bare(nextWord)
  return classified.kind === "ending" && STOPS.has(classified.sound ?? "") && /^[b-df-hj-np-tv-z]/.test(next)
}

const respelledOf = (input: ClassifyInput, classified: Classified): Classified => {
  if (classified.say === null) return classified
  const names = input.phonemes.map(entry => entry.phoneme)
  const pieces = piecesOf(names, spansOf(names.length, input.syllables)).map(units => respellPiece(names, units))
  const unitAt = (i: number) => pieces.flat().find(unit => i >= unit.from && i < unit.to)?.ipa ?? names[i]
  const dropped = classified.kind === "dropped" ? (classified.syllable ?? 0) : null
  return {
    ...classified,
    say: joined(pieces),
    sound:
      dropped !== null
        ? joined([pieces[dropped]])
        : classified.phoneme !== null
          ? unitAt(classified.phoneme)
          : classified.sound,
    said: dropped !== null ? joined(pieces, dropped) : classified.said,
  }
}

export const darkOf = (row: ShadowRow) => {
  const raws = rawFor(row.words, row.rawWords)
  return row.words.map((word, i) => {
    if (word.lit || word.filler || !word.learner || !bare(word.text)) return null
    const input = inputOf(word, raws[i])
    const classified = classify(input)
    return unreleasedStop(classified, row.words[i + 1]?.text) ? null : respelledOf(input, classified)
  })
}
