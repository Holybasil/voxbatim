/**
 * Correcting a mis-transcribed word in one caption line.
 *
 * Pure — no network, no filesystem. `scripts/retext.ts` is the shell that reads, asks the database
 * what would break, and writes.
 *
 * **This is the counterpart of retime.ts, and the symmetry is the whole design.** `retime.ts`
 * rewrites timestamps and never text; this rewrites text and never timestamps. Nothing else in the
 * repository changes a sentence's characters at all: `resplit.ts` re-partitions and *verifies the
 * concatenation is byte-identical*, refusing the write otherwise.
 *
 * That refusal exists because a sentence's text is the key to three separate things — its entry in
 * `index.zh.json`, its entry in `index.words.json`, and `sentence_text` on every saved expression in
 * the `units` table, where it is also part of the unique index. So changing one word detaches all
 * three at once, and the point of this module is to make that consequence visible and handled rather
 * than discovered.
 */
import { splitWords } from "./align-words.ts"
import type { CsvRow } from "./csv.ts"
import { checkAnchor } from "./unit-anchors.ts"
import { appleByRow, offsetsByRow, wordTimesFile } from "./word-times.ts"

/**
 * What a correction would do, or why it must not happen.
 *
 * @param rows      index.csv as `{startTime, endTime, text}[]`
 * @param from      the line's current text, verbatim and complete
 * @param to        what it should say
 * @param line      1-based line number; needed only when several lines read `from`
 * @param hasZh     whether `index.zh.json` has an entry for `from`
 * @param hasZhTo   whether `index.zh.json` has an entry for `to`
 * @param timings   `index.words.json`, to find the line's word times in `words` or `repeats`
 * @param dropZh    the caller knows the translation followed the misheard word
 *
 * @returns `{ok: false, problem}` or a plan.
 */
export function planRetext({
  rows,
  from,
  to,
  line,
  hasZh = false,
  hasZhTo = false,
  dropZh = false,
  timings = null,
}: {
  rows
  from
  to
  line?: number
  hasZh?: boolean
  hasZhTo?: boolean
  dropZh?: boolean
  timings?: { words: Record<string, number[]>; repeats?: Record<string, (number[] | null)[]> } | null
}) {
  if (!from) return { ok: false, problem: "no --from text given" }
  if (!to || !to.trim()) return { ok: false, problem: "no --to text given" }
  if (to === from) return { ok: false, problem: "--to is identical to --from; nothing to correct" }

  const matches = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.text === from)

  if (matches.length === 0) return { ok: false, problem: "no line has that exact text" }

  /*
   * Two lines with the same text cannot be told apart by text, so a line number has to name one.
   */
  let match = matches[0]
  if (matches.length > 1) {
    if (line === undefined)
      return { ok: false, problem: `${matches.length} lines have that exact text, so this cannot say which one` }
    match = matches.find(({ index }) => index === line - 1)
    if (!match) return { ok: false, problem: `line ${line} does not read that text` }
  }
  if (line !== undefined && match.index !== line - 1)
    return { ok: false, problem: `expected line ${line}, found it on ${match.index + 1}` }

  const into = rows.some(row => row.text === to)

  const fromWords = splitWords(from).length
  const toWords = splitWords(to).length
  const wordCountChanged = fromWords !== toWords

  return {
    ok: true,
    lineIndex: match.index,
    row: match.row,
    shared: matches.length > 1,
    into,
    fromWords,
    toWords,
    wordCountChanged,
    /*
     * A translation is moved unless the caller says it followed the misheard word. This module
     * cannot judge whether the Chinese is still right — on the three corrections this was built for
     * it already was, because translate.ts had silently understood the intended word and rendered
     * *that* ("Mabel gazing" → 自我陶醉). Dropping a correct translation costs a paid re-run and turns
     * the coverage test red until translate.ts runs. So it moves by default, and the caller shows it
     * to a human.
     */
    zh: into && hasZhTo ? "existing" : !hasZh ? "absent" : dropZh ? "drop" : "move",
    /*
     * Word offsets are one integer per whitespace-separated word, zipped on positionally. Same
     * count means the correction swapped one word for one word and every offset still describes the
     * word it did before. A different count makes them describe the wrong words, and there is no
     * way to repair that here — the entry goes, the line falls back to whole-sentence highlighting,
     * and words.ts has to run again.
     */
    words: !timings || !offsetsByRow(rows, timings)[match.index] ? "absent" : wordCountChanged ? "drop" : "move",
  }
}

/**
 * The rows a correction produces.
 *
 * Timestamps are carried through by identity rather than re-derived, so the post-condition — every
 * timestamp byte-identical, one text changed, row count unchanged — holds by construction.
 */
export function applyRetext(rows: CsvRow[], lineIndex: number, to: string) {
  return rows.map((row, index) => (index === lineIndex ? { ...row, text: to } : row))
}

/**
 * What must be true of the result, checked against the input rather than assumed.
 *
 * @returns a list of violations; empty means the write is safe.
 */
export function verifyRetext(before: CsvRow[], after: CsvRow[], lineIndex: number, to: string) {
  const problems: string[] = []
  if (before.length !== after.length) problems.push(`row count changed: ${before.length} → ${after.length}`)

  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    if (before[i].startTime !== after[i].startTime || before[i].endTime !== after[i].endTime) {
      problems.push(`line ${i + 1}: a timestamp moved, and this must never move one`)
    }
    const changed = before[i].text !== after[i].text
    if (i === lineIndex && !changed) problems.push(`line ${i + 1}: the target text did not change`)
    if (i !== lineIndex && changed) problems.push(`line ${i + 1}: text changed but was not the target`)
  }

  if (after[lineIndex]?.text !== to) problems.push("the target line does not read as requested")
  return problems
}

const isOrphanedIn = (unit, rows) => checkAnchor(unit, rows).some(problem => problem.kind === "orphaned")

function rekeyCaptionEntry(map, from, to, action, shared = false) {
  if (action === "absent") return map
  const { [from]: value, ...rest } = map
  const kept = shared ? map : rest
  return action === "move" ? { ...kept, [to]: value } : kept
}

export function rekeyRetext({ rows, after, plan, from, to, translations, timings }) {
  const offsets = offsetsByRow(rows, timings)
  const marks = appleByRow(rows, timings)
  if (plan.words !== "move") {
    offsets[plan.lineIndex] = null
    marks[plan.lineIndex] = false
  }
  return {
    translations: rekeyCaptionEntry(translations, from, to, plan.zh === "existing" ? "drop" : plan.zh, plan.shared),
    timings: wordTimesFile(after, offsets, timings, marks),
  }
}

export function planRetextBatch({
  rows,
  entries,
  translations = {},
  words = {},
  repeats = {},
  apple = {},
  units = null as { sentenceText: string; selectedText: string | null }[] | null,
  uncheckedOk = false,
}) {
  let current = rows
  let zh = translations
  let timings = { words, repeats, apple }

  const outcomes = entries.map(entry => {
    const plan = planRetext({
      rows: current,
      from: entry.from,
      to: entry.to,
      line: entry.line,
      hasZh: Object.hasOwn(zh, entry.from ?? ""),
      hasZhTo: Object.hasOwn(zh, entry.to ?? ""),
      timings,
      dropZh: Boolean(entry.dropTranslation),
    })
    if (!plan.ok) return { entry, status: "refused", problem: plan.problem }

    const after = applyRetext(current, plan.lineIndex, entry.to)
    const violations = verifyRetext(current, after, plan.lineIndex, entry.to)
    if (violations.length) return { entry, plan, status: "refused", problem: violations.join("; ") }

    if (units === null && !uncheckedOk) return { entry, plan, status: "unchecked" }
    const orphaned = (units ?? []).filter(unit => !isOrphanedIn(unit, current) && isOrphanedIn(unit, after))
    if (orphaned.length) return { entry, plan, status: "orphan", orphaned }

    const translation = zh[plan.zh === "existing" ? entry.to : entry.from] ?? null
    const rekeyed = rekeyRetext({
      rows: current,
      after,
      plan,
      from: entry.from,
      to: entry.to,
      translations: zh,
      timings,
    })
    zh = rekeyed.translations
    timings = rekeyed.timings
    current = after
    return { entry, plan, status: "applied", translation, unitsChecked: units !== null }
  })

  return { rows: current, translations: zh, timings, outcomes }
}

export function changedSpan(from, to, context = 3) {
  const a = from.split(/\s+/)
  const b = to.split(/\s+/)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return {
    before: a.slice(Math.max(0, start - context), start).join(" "),
    removed: a.slice(start, a.length - end).join(" ") || "∅",
    added: b.slice(start, b.length - end).join(" ") || "∅",
    after: a.slice(a.length - end, a.length - end + context).join(" "),
    truncatedBefore: start > context,
    truncatedAfter: end > context,
  }
}
