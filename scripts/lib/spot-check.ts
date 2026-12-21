/**
 * Choosing which caption lines are worth a human's ears.
 *
 * Three things about an ingested episode cannot be checked by any test: that the English matches what
 * was said, that the Chinese is right, and that the sentences were split in sensible places. Someone
 * has to listen and read. A 30-minute episode is ~500 lines, so "listen to the whole thing" is the
 * same as "nobody checks" — the job of this module is to turn that into about twenty lines.
 *
 * Every rule and threshold below was measured against the three shipped episodes (1461 sentences,
 * all translated) rather than guessed. The hit rates are recorded per rule because a rule that fires
 * on 16% of lines is not a signal, it is noise wearing a signal's clothes.
 *
 * Pure — no filesystem, no network, no ffmpeg. Silence drift is measured by the caller and passed in,
 * for the same reason vtt-to-sentences stays pure: this is where the rules live, and rules should be
 * testable against invented input.
 */
import { HAS_TRANSLATION, IS_CHINESE } from "../../shared/language.ts"
import { normalizeWords } from "./ad-cuts.ts"

/** Measured on the three shipped episodes; see the note on each. */
export const DEFAULTS = {
  /** About twenty lines is what someone will actually check. Past that the list gets skimmed. */
  maxPicks: 20,
  /**
   * How many picks one reason may claim. A **hard** cap: the list is allowed to come back short.
   *
   * Binding on the shipped library: over 59 episodes it holds back 193 `translation-ratio` lines, and
   * held back 990 `translation-duplicate` lines before short replies stopped counting as duplicates.
   * Without it one reason fills every slot.
   *
   * Padding the list back to `maxPicks` from what the cap held back was tried and removed. It defeats
   * the cap — the held-back picks are by definition more of the same reason — and it costs the reader
   * twelve near-identical lines to check for no new information. A short list is free; a diluted one
   * is not. What is held back is *counted and returned*, never silently dropped.
   */
  maxPerReason: 6,
  /** Lines at each end of the episode. Edge trimming is the thing most likely to have clipped them. */
  edgeLines: 2,
  /** Lines on each side of an ad-cut seam. The splice is between them. */
  seamLines: 1,
  /** How many of the worst silence-drift switch points to take. */
  driftPicks: 5,
  /**
   * Extremes of sentence length, as a top-N rather than a threshold.
   *
   * The obvious rule — flag lines under 15 or over 140 characters — fires on 6.7% and 3.9% of lines
   * (98 and 57 of 1461). That is 30-odd lines an episode from one rule, drowning everything else.
   * The N most extreme lines give the same evidence at a fixed cost.
   */
  lengthPicks: 3,
  /**
   * zh chars per en char. Measured distribution: min 0.127, p5 0.222, p50 0.309, p95 0.500, max 1.000.
   * These bounds sit outside p5/p95 and fire on 1.1% of lines — tight enough to mean something.
   */
  minRatio: 0.15,
  maxRatio: 0.75,
}

/**
 * Why each reason is worth a listen, and how heavily it outranks the others when the list is trimmed
 * to `maxPicks`. Higher wins.
 *
 * The ordering is by *how likely the line is actually wrong*, not by how interesting it is. A missing
 * translation is certainly wrong; a line containing a number is only a place whisper tends to slip.
 */
export const REASON_WEIGHT = {
  /** No translation for this sentence. Certain defect — episode-data.test.ts fails on it too. */
  "translation-missing": 100,
  /** Adjacent to an ad-cut seam: the audio here is spliced, and it is where a cut lands badly. */
  "ad-seam": 90,
  /**
   * Ends without terminal punctuation and the next line does not continue in lowercase — so it reads
   * as a sentence boundary and is not one. Measured 3 of 1461 (0.2%): rare, specific, and exactly the
   * mis-split this is looking for. The unrefined version of this rule fires on 16.1% and is useless.
   */
  fragment: 80,
  /**
   * Two different English sentences share one Chinese translation, unless `sameWords` says sharing is
   * expected. Of 982 such pairs in 58 episodes, 905 were short replies ("Yeah." / "Right." → 对。) and 46
   * the cold open replaying the body with a word or two more; none was wrong. Of the other 31, three were
   * the same audio heard as two different words (pull / pole), so a changed word is still flagged.
   */
  "translation-duplicate": 70,
  /** The caller measured this switch point far from any silence. Evidence, not suspicion. */
  "silence-drift": 60,
  /** zh/en character ratio outside the measured p5–p95 band by a margin. Measured 1.1% of lines. */
  "translation-ratio": 50,
  /** First or last lines: what edge trimming would have clipped. */
  edge: 40,
  /** Digits, currency or percent — whisper's weakest ground. Measured 1.5%. */
  numeral: 30,
  /** Two or more consecutive capitals: an acronym or a proper noun. Measured 1.3%. */
  acronym: 25,
  /** The extremes of sentence length, as a top-N. See `lengthPicks`. */
  longest: 20,
  shortest: 20,
}

const SHORT_REPLY_WORDS = 3
const MAX_ADDED_WORDS = 4
const NEGATION = /\b(?:no|not|never|nothing|nobody|none|nope)\b|n['’]t\b/
const inOrderWithin = (short: string[], long: string[]) => {
  let k = 0
  for (const w of long) if (w === short[k]) k++
  return k === short.length
}

/**
 * Whether two English sentences sharing one translation is expected: the same polarity, and either both
 * short replies or one sentence's words in order inside the other with at most a few words added.
 */
function sameWords(a: string, b: string) {
  if (NEGATION.test(a.toLowerCase()) !== NEGATION.test(b.toLowerCase())) return false
  const [x, y] = [normalizeWords(a), normalizeWords(b)].sort((p, q) => p.length - q.length)
  if (new Set(x).size <= SHORT_REPLY_WORDS && new Set(y).size <= SHORT_REPLY_WORDS) return true
  return y.length - x.length <= MAX_ADDED_WORDS && inOrderWithin(x, y)
}

const TERMINAL = /[.!?…]['"’”)\]]?$/
const NUMERAL = /[0-9$£€%]/
const ACRONYM = /\b[A-Z]{2,}\b/

interface SpotPick {
  index: number
  start: number
  text: string
  zh: string | null
  reasons: string[]
  weight: number
}

/** Indices of the n entries with the largest `score`, ties broken by index for a stable result. */
function topBy<T>(items: T[], n: number, score: (item: T) => number) {
  return items
    .map((it, index) => ({ index, value: score(it) }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .slice(0, n)
    .map(x => x.index)
}

/**
 * Pick the lines worth checking by hand.
 *
 * @param episode.sentences seconds on the served timeline
 * @param episode.translations keyed by English sentence, as index.zh.json is
 * @param episode.seams ad-cut join points, in served-timeline seconds
 * @param episode.drift from switchPointDrift, already filtered
 * @param options overrides for DEFAULTS
 * @returns `picks` is ordered by position in the episode, so it can be worked through top to bottom.
 *          `omitted` counts what the caps held back, by reason — print it, never drop it silently.
 */
export function pickSpotChecks(
  {
    sentences,
    translations = {},
    seams = [],
    drift = [],
  }: {
    sentences?: { start: number; end: number; text: string }[]
    translations?: Record<string, string>
    seams?: number[]
    drift?: { index: number; distance: number }[]
  },
  options: Partial<typeof DEFAULTS> = {},
): { picks: SpotPick[]; omitted: Record<string, number>; flagged: number } {
  const opts = { ...DEFAULTS, ...options }
  if (!Array.isArray(sentences) || !sentences.length) return { picks: [], omitted: {}, flagged: 0 }

  /** index → Set of reasons */
  const hits = new Map<number, Set<string>>()
  const add = (i: number, reason: string) => {
    if (i < 0 || i >= sentences.length) return
    if (!hits.has(i)) hits.set(i, new Set())
    hits.get(i)!.add(reason)
  }

  const textAt = (i: number) => (sentences[i].text ?? "").trim()
  const translationOf = (i: number) => {
    const t = translations[sentences[i].text] ?? translations[textAt(i)]
    return typeof t === "string" && t.length ? t : null
  }

  /* Edges — what an edge trim would have clipped. */
  for (let i = 0; i < Math.min(opts.edgeLines, sentences.length); i++) {
    add(i, "edge")
    add(sentences.length - 1 - i, "edge")
  }

  /* Ad seams. A seam sits between two lines; flag whichever lines straddle it. */
  for (const seam of seams) {
    for (let i = 0; i < sentences.length; i++) {
      const s = sentences[i]
      if (s.end >= seam - 0.001) {
        for (let k = 0; k <= opts.seamLines; k++) {
          add(i - k, "ad-seam")
          add(i + k, "ad-seam")
        }
        break
      }
    }
  }

  /* Measured silence drift, worst first. */
  for (const d of [...drift].sort((a, b) => b.distance - a.distance).slice(0, opts.driftPicks)) {
    add(d.index, "silence-drift")
  }

  /* Per-line text rules. */
  for (let i = 0; i < sentences.length; i++) {
    const text = textAt(i)
    if (!text) continue

    if (NUMERAL.test(text)) add(i, "numeral")
    if (ACRONYM.test(text)) add(i, "acronym")

    /*
     * A split is suspicious when the line does not end a sentence *and* the next line does not read
     * as a continuation. Requiring both is what takes this from 16.1% of lines to 0.2%.
     */
    if (!TERMINAL.test(text) && i + 1 < sentences.length) {
      const next = textAt(i + 1)
      if (next && !/^[a-z]/.test(next)) add(i, "fragment")
    }
  }

  /* Length extremes, as top-N. */
  for (const i of topBy(sentences, opts.lengthPicks, s => (s.text ?? "").trim().length)) add(i, "longest")
  for (const i of topBy(sentences, opts.lengthPicks, s => -(s.text ?? "").trim().length)) add(i, "shortest")

  /* Translation rules. */
  const zhFirstSeen = new Map<string, number>()
  for (let i = 0; i < sentences.length; i++) {
    const text = textAt(i)
    if (!text) continue
    const zh = translationOf(i)

    if (!zh) {
      if (HAS_TRANSLATION) add(i, "translation-missing")
      continue
    }

    const ratio = zh.length / text.length
    if (IS_CHINESE && (ratio < opts.minRatio || ratio > opts.maxRatio)) add(i, "translation-ratio")

    const seen = zhFirstSeen.get(zh)
    if (seen === undefined) zhFirstSeen.set(zh, i)
    else if (textAt(seen) !== text && !sameWords(textAt(seen), text)) {
      add(seen, "translation-duplicate")
      add(i, "translation-duplicate")
    }
  }

  const picks = [...hits.entries()].map(([index, reasons]) => {
    const list = [...reasons].sort((a, b) => (REASON_WEIGHT[b] ?? 0) - (REASON_WEIGHT[a] ?? 0) || a.localeCompare(b))
    return {
      index,
      start: sentences[index].start,
      text: textAt(index),
      zh: translationOf(index),
      reasons: list,
      /* Rank on the strongest reason, not the sum: five weak flags do not make a strong one. */
      weight: Math.max(...list.map(r => REASON_WEIGHT[r] ?? 0)),
    }
  })

  const ranked = picks.sort((a, b) => b.weight - a.weight || a.index - b.index)

  const claimed = new Map<string, number>()
  const omitted: Record<string, number> = {}
  const chosen: SpotPick[] = []
  for (const pick of ranked) {
    const primary = pick.reasons[0]
    const count = claimed.get(primary) ?? 0
    if (chosen.length >= opts.maxPicks || count >= opts.maxPerReason) {
      omitted[primary] = (omitted[primary] ?? 0) + 1
      continue
    }
    claimed.set(primary, count + 1)
    chosen.push(pick)
  }

  return { picks: chosen.sort((a, b) => a.index - b.index), omitted, flagged: ranked.length }
}
