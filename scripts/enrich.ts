#!/usr/bin/env node

/**
 * Analyse every saved expression with the drawer's prompt, report what would be saved, and save it.
 *
 *   node --env-file=.env.local scripts/enrich.ts --dry-run --out <dir> [--limit N] [--concurrency N] [slug…]
 *   node --env-file=.env.local scripts/enrich.ts --apply --out <dir> --confirm <rows>
 *
 * `--dry-run` reads `units` through the same query as `check-units.ts`, writes nothing to the
 * database, and leaves `report.md` and `proposals.json` in `<dir>`. Answers are cached in
 * `<dir>/analyses.json`, so a rerun only asks about what is new.
 *
 * `--apply` writes exactly `<dir>/proposals.json`, by id, and only when `--confirm` repeats the row
 * count the dry run printed and every row it touches is still live:
 * - each expression the mentor picked out becomes a `selection` unit of its own;
 * - a highlighted stretch longer than one expression is tombstoned once its expressions exist;
 * - a highlighted stretch that is one expression keeps its row and gains the enrich columns;
 * - each sentence's analysis goes into `sentence_analyses`, so the drawer opens it without paying.
 */
import { neon } from "@neondatabase/serverless"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { lemmaKey } from "../shared/lemma-key.ts"
import { analyzeMessage, locateSpan, spanOf } from "../shared/sentence-analysis.ts"
import { runClaude } from "./lib/claude-cli.ts"
import { readCsv } from "./lib/csv.ts"
import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import { buildIndex, findMatches, matchability } from "./lib/library-matches.ts"
import { ANALYZE_SCHEMA, ANALYZE_SYSTEM, MENTOR_MODEL, PROMPT_VERSION, isAnalysis } from "./lib/sentence-analysis.ts"
import { toAnchorUnit, unitsQuery } from "./lib/unit-anchors.ts"

const BASE = "public/podcast-folder"

const args = process.argv.slice(2)
const valueOf = (flag: string) => {
  const at = args.indexOf(flag)
  return at === -1 ? null : args[at + 1]
}
const fail: (message: string) => never = message => {
  console.error(message)
  process.exit(1)
}

const dryRun = args.includes("--dry-run")
const apply = args.includes("--apply")
if (dryRun === apply) fail("pass exactly one of --dry-run or --apply")
const outDir = valueOf("--out")
if (!outDir) fail("--out <dir> is required")
const limit = Number(valueOf("--limit") ?? Infinity)
const concurrency = Number(valueOf("--concurrency") ?? 3)
const flagValues = new Set(["--out", "--limit", "--concurrency", "--confirm"].map(valueOf).filter(Boolean))
const requested = args.filter(a => !a.startsWith("--") && !flagValues.has(a))

const urlProblem = checkDatabaseUrl(process.env.DATABASE_URL, "scripts/enrich.ts")
if (urlProblem) fail(urlProblem)
const sql = neon(process.env.DATABASE_URL!)

type SavedUnit = ReturnType<typeof toAnchorUnit> & { userId: string; createdAt: string }

const readUnits = async (slugs: string[]): Promise<SavedUnit[]> => {
  const { text, params } = unitsQuery(slugs, null)
  try {
    const rows = await sql.query(text, params)
    return rows.map(row => ({
      ...toAnchorUnit(row),
      userId: String(row.user_id),
      createdAt: new Date(row.created_at).toISOString(),
    }))
  } catch (error) {
    fail(`failed: ${describe(error)}`)
  }
}

const proposalsPath = join(outDir, "proposals.json")

if (apply) {
  if (!existsSync(proposalsPath)) fail(`no ${proposalsPath}; run --dry-run first`)
  const plan = JSON.parse(readFileSync(proposalsPath, "utf8"))
  if (plan.promptVersion !== PROMPT_VERSION)
    fail(`proposals are from prompt v${plan.promptVersion}, current is v${PROMPT_VERSION}; run --dry-run again`)
  if (Number(valueOf("--confirm")) !== plan.total)
    fail(`--confirm must repeat the row count the dry run printed (${plan.total})`)

  const live = new Map((await readUnits([])).map(unit => [unit.id, unit]))
  const stale = [
    ...new Set([...plan.updates.map(u => u.id), ...plan.tombstones.map(t => t.id), ...plan.inserts.map(i => i.from)]),
  ].filter(id => !live.has(id))
  if (stale.length) fail(`these units changed since the dry run, run it again: ${stale.join(", ")}`)

  console.log(
    `writing ${plan.inserts.length} new expressions, ${plan.updates.length} enrich updates, ` +
      `${plan.tombstones.length} tombstones, ${plan.analyses.length} analyses`,
  )
  console.log(`  update ids: ${plan.updates.map(u => u.id).join(", ") || "none"}`)
  console.log(`  tombstone ids: ${plan.tombstones.map(t => t.id).join(", ") || "none"}`)

  let inserted = 0
  for (const row of plan.inserts) {
    const e = row.enrich
    const result = await sql.query(
      `insert into units (id, user_id, kind, slug, selected_text, sentence_text, sentence_zh,
         lemma_key, lemma_display, pos, lexical_type, sense_zh, search_patterns, created_at, updated_at)
       values ($1, $2, 'selection', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
       on conflict (user_id, kind, slug, sentence_text, coalesce(selected_text, '')) do nothing
       returning id`,
      [
        row.id,
        row.userId,
        row.slug,
        row.selectedText,
        row.sentenceText,
        row.sentenceZh,
        e.lemmaKey,
        e.lemmaDisplay,
        e.pos,
        e.lexicalType,
        e.senseZh,
        JSON.stringify(e.searchPatterns),
        row.createdAt,
      ],
    )
    inserted += result.length
  }
  let updated = 0
  for (const { id, userId, enrich: e } of plan.updates) {
    const result = await sql.query(
      `update units set lemma_key = $3, lemma_display = $4, pos = $5, lexical_type = $6, sense_zh = $7,
         search_patterns = $8, updated_at = now()
       where user_id = $1 and id = $2 and deleted_at is null returning id`,
      [userId, id, e.lemmaKey, e.lemmaDisplay, e.pos, e.lexicalType, e.senseZh, JSON.stringify(e.searchPatterns)],
    )
    updated += result.length
  }
  let tombstoned = 0
  for (const { id, userId } of plan.tombstones) {
    const result = await sql.query(
      "update units set deleted_at = now(), updated_at = now() where user_id = $1 and id = $2 and deleted_at is null returning id",
      [userId, id],
    )
    tombstoned += result.length
  }
  let cached = 0
  for (const row of plan.analyses) {
    const result = await sql.query(
      `insert into sentence_analyses (user_id, slug, sentence_text, status, model, prompt_version, body)
       values ($1, $2, $3, 'done', $4, $5, $6)
       on conflict (user_id, slug, sentence_text) do nothing
       returning slug`,
      [row.userId, row.slug, row.sentenceText, row.model, plan.promptVersion, JSON.stringify(row.analysis)],
    )
    cached += result.length
  }
  console.log(
    `done: ${inserted}/${plan.inserts.length} inserted (the rest already existed), ${updated} updated, ` +
      `${tombstoned} tombstoned, ${cached}/${plan.analyses.length} analyses cached (the rest were already there)`,
  )
  process.exit(0)
}

const units = await readUnits(requested)

const episodes = readdirSync(BASE)
  .filter(slug => existsSync(join(BASE, slug, "index.csv")))
  .map(slug => {
    const meta = existsSync(join(BASE, slug, "index.json"))
      ? JSON.parse(readFileSync(join(BASE, slug, "index.json"), "utf8"))
      : {}
    const lines = readCsv(join(BASE, slug, "index.csv"))
      .map(row => row.text)
      .filter(line => line.trim())
    return { slug, name: meta.name ?? slug, lines }
  })
const bySlug = new Map(episodes.map(episode => [episode.slug, episode]))
const library = buildIndex(episodes)

const jobKey = (unit: SavedUnit) =>
  JSON.stringify([unit.slug, unit.sentenceText, unit.kind === "selection" ? unit.selectedText : null])

const contextOf = (unit: SavedUnit) => {
  const lines = bySlug.get(unit.slug)?.lines ?? []
  const at = lines.indexOf(unit.sentenceText)
  if (at === -1) return { before: [], after: [] }
  return { before: lines.slice(Math.max(0, at - 2), at), after: lines.slice(at + 1, at + 3) }
}

mkdirSync(outDir, { recursive: true })
const cachePath = join(outDir, "analyses.json")
const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {}
const saveCache = () => writeFileSync(cachePath, JSON.stringify(cache, null, 2) + "\n")

const jobs = [...new Map(units.map(unit => [jobKey(unit), unit])).values()]
  .filter(unit => cache[jobKey(unit)]?.promptVersion !== PROMPT_VERSION)
  .slice(0, limit)

console.log(`${units.length} saved, ${jobs.length} to analyse, ${concurrency} at a time`)

let done = 0
const analyse = async (unit: SavedUnit) => {
  const { before, after } = contextOf(unit)
  const message = analyzeMessage({
    episodeName: bySlug.get(unit.slug)?.name ?? unit.slug,
    before,
    sentenceText: unit.sentenceText,
    after,
    focus: unit.kind === "selection" ? unit.selectedText : null,
  })
  try {
    const answer = await runClaude(message, {
      systemPrompt: ANALYZE_SYSTEM,
      model: MENTOR_MODEL,
      effort: "medium",
      jsonSchema: ANALYZE_SCHEMA,
    })
    if (!isAnalysis(answer.structured)) throw new Error("answer does not match the schema")
    cache[jobKey(unit)] = { promptVersion: PROMPT_VERSION, model: answer.model, analysis: answer.structured }
  } catch (error) {
    cache[jobKey(unit)] = { promptVersion: null, error: String((error as Error).message ?? error) }
  }
  saveCache()
  done += 1
  console.log(`  ${done}/${jobs.length} ${cache[jobKey(unit)].error ? "✗" : "✓"} ${unit.sentenceText.slice(0, 60)}`)
}

const queue = [...jobs]
await Promise.all(
  Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (queue.length) await analyse(queue.shift()!)
  }),
)

const describeExpression = (expression, unit: SavedUnit) => {
  const key = lemmaKey(expression.lemma)
  const span = spanOf(expression, unit.sentenceText)
  const { matchable, reason } = matchability(expression.forms, library.wordCounts)
  const matches = matchable
    ? findMatches(library, expression.forms, { slug: unit.slug, text: unit.sentenceText })
    : null
  return { ...expression, lemmaKey: key, span, reason, matches }
}

const enrichOf = expression => ({
  lemmaKey: expression.lemmaKey,
  lemmaDisplay: expression.lemma,
  pos: expression.pos,
  lexicalType: expression.type,
  senseZh: expression.sense_zh,
  searchPatterns: [...new Set(expression.forms.map(f => f.trim().toLowerCase()).filter(Boolean))],
})

const sentenceKey = (slug: string, sentenceText: string) => JSON.stringify([slug, sentenceText])
const unitKey = (slug: string, sentenceText: string, selectedText: string | null) =>
  JSON.stringify([slug, sentenceText, selectedText])
const liveKeys = new Set(units.map(unit => unitKey(unit.slug, unit.sentenceText, unit.selectedText)))

type Enrich = ReturnType<typeof enrichOf>

interface Insert {
  id: string
  userId: string
  slug: string
  sentenceText: string
  selectedText: string
  sentenceZh: string | null
  createdAt: string
  from: string
  enrich: Enrich
}

interface Analysis {
  userId: string
  slug: string
  sentenceText: string
  model: string
  analysis: unknown
}

const inserts: Insert[] = []
const updates: { id: string; userId: string; enrich: Enrich }[] = []
const tombstones: { id: string; userId: string; selectedText: string | null }[] = []
const analyses = new Map<string, Analysis>()
const failures: SavedUnit[] = []
const report: string[] = []
const say = (line: string) => report.push(line)
const quote = (text: string) => `“${text}”`

const propose = (unit: SavedUnit, expression) => {
  const key = unitKey(unit.slug, unit.sentenceText, expression.span)
  if (liveKeys.has(key)) return "already saved"
  liveKeys.add(key)
  inserts.push({
    id: randomUUID(),
    userId: unit.userId,
    slug: unit.slug,
    sentenceText: unit.sentenceText,
    selectedText: expression.span,
    sentenceZh: unit.sentenceZh,
    createdAt: unit.createdAt,
    from: unit.id,
    enrich: enrichOf(expression),
  })
  return "new"
}

const matchesLines = expression => {
  if (!expression.matches) return [`    - In other episodes: not searched (${expression.reason})`]
  const head = `    - In other episodes: ${expression.matches.total}${expression.matches.total ? `, the first ${expression.matches.picked.length} below` : ""}`
  return [head, ...expression.matches.picked.map(line => `      - ${line.name}: ${quote(line.text)}`)]
}

const expressionLines = (expression, i, verdict) => [
  `  - ${i + 1}. **${expression.span ?? expression.surface}** → ${expression.lemma} (\`${expression.lemmaKey}\`) · ${expression.type} · ${expression.sense_zh} · ${verdict}`,
  `    - Forms: ${expression.forms.join(", ")}`,
  ...matchesLines(expression),
]

const body: string[] = []
const sayTo = (target: string[]) => (line: string) => target.push(line)

for (const [title, kind] of [
  ["Saved expressions", "selection"],
  ["Saved sentences", "sentence"],
]) {
  const group = units.filter(u => u.kind === kind)
  const out = sayTo(body)
  out(`## ${title} (${group.length})`)
  out("")
  let currentSlug: string | null = null
  for (const unit of group) {
    if (unit.slug !== currentSlug) {
      currentSlug = unit.slug
      out(`### ${bySlug.get(unit.slug)?.name ?? unit.slug}`)
      out("")
    }
    const entry = cache[jobKey(unit)]
    out(
      `- ${kind === "selection" ? `**${unit.selectedText}**` : "Whole sentence"} · saved ${unit.createdAt.slice(0, 10)} · id \`${unit.id.slice(0, 8)}\``,
    )
    out(`  > ${unit.sentenceText}`)
    if (!entry?.analysis || entry.promptVersion !== PROMPT_VERSION) {
      out(`  - ✗ No analysis: ${entry?.error ?? "not run"}`)
      failures.push(unit)
      out("")
      continue
    }
    const analysis = entry.analysis
    const aKey = sentenceKey(unit.slug, unit.sentenceText)
    if (kind === "sentence" || !analyses.has(aKey))
      analyses.set(aKey, {
        userId: unit.userId,
        slug: unit.slug,
        sentenceText: unit.sentenceText,
        model: entry.model ?? MENTOR_MODEL,
        analysis,
      })
    out(`  - In context: ${analysis.meaning_zh}`)
    const expressions = analysis.expressions.map(expression => describeExpression(expression, unit))

    if (kind === "selection") {
      const selected = locateSpan(unit.selectedText!, unit.sentenceText) ?? unit.selectedText!
      const inside = expressions.filter(e => e.span && selected.includes(e.span))
      if (!inside.length) {
        out(
          `  - ⚠ No expression the mentor found is inside this selection, so it stays as it is: ${expressions.map(e => quote(e.surface)).join(", ") || "(none)"}`,
        )
        failures.push(unit)
        out("")
        continue
      }
      const same = inside.find(e => e.span === selected)
      if (same) {
        updates.push({ id: unit.id, userId: unit.userId, enrich: enrichOf(same) })
        out(`  - The selection is exactly one expression: it stays, with its base form added`)
      } else {
        tombstones.push({ id: unit.id, userId: unit.userId, selectedText: unit.selectedText })
        out(
          `  - The selection is longer than one expression: the ${inside.length} below are saved on their own, and the long one is marked deleted (recoverable)`,
        )
      }
      inside.forEach((expression, i) => {
        const verdict = expression === same ? "base form added" : propose(unit, expression)
        body.push(...expressionLines(expression, i, verdict))
      })
      const outside = expressions.filter(e => !inside.includes(e))
      if (outside.length)
        out(
          `  - Also in the sentence, outside the selection and not saved: ${outside.map(e => quote(e.surface)).join(", ")}`,
        )
    } else {
      if (!expressions.length) out(`  - The mentor found no expression worth learning on its own; the sentence stays`)
      expressions.forEach((expression, i) => {
        const verdict = expression.span ? propose(unit, expression) : "⚠ not found in the sentence, cannot be saved"
        if (!expression.span) failures.push(unit)
        body.push(...expressionLines(expression, i, verdict))
      })
    }
    out("")
  }
}

const byLemma = new Map<string, (Insert | ((typeof updates)[number] & SavedUnit))[]>()
for (const row of [...inserts, ...updates.map(u => ({ ...u, ...units.find(x => x.id === u.id)! }))]) {
  const key = row.enrich.lemmaKey
  if (!byLemma.has(key)) byLemma.set(key, [])
  byLemma.get(key)!.push(row)
}
const repeated = [...byLemma].filter(([, rows]) => rows.length > 1)

const total = inserts.length + updates.length + tombstones.length + analyses.size

say(`# Analyses for saved expressions (dry run)`)
say("")
say(
  `Written ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · prompt v${PROMPT_VERSION} · model ${MENTOR_MODEL}`,
)
say("")
say(
  `${units.length} saved: ${units.filter(u => u.kind === "sentence").length} whole sentences, ${units.filter(u => u.kind === "selection").length} expressions. This report only read the database and wrote nothing to it.`,
)
say("")
say(`**Applying it writes ${total} rows:**`)
say("")
say(
  `- ${inserts.length} new expressions (found in whole sentences and long selections, each with its base form and meaning, dated like the save they came from)`,
)
say(`- ${updates.length} saves gain a base form (the selection was exactly one expression)`)
say(`- ${tombstones.length} long selections marked deleted (split into the expressions above; recoverable)`)
say(`- ${analyses.size} sentence analyses (opening these lines again costs nothing)`)
say("")
say(
  `Read it through. When it is right, run \`node --env-file=.env.local scripts/enrich.ts --apply --out <this folder> --confirm ${total}\``,
)
say("")
report.push(...body)
say(`## Base forms saved more than once (${repeated.length})`)
say("")
if (!repeated.length) say("None.")
for (const [key, rows] of repeated) {
  say(`- \`${key}\``)
  for (const row of rows)
    say(
      `  - ${row.enrich.lemmaDisplay} (${row.enrich.senseZh}), ${bySlug.get(row.slug)?.name ?? row.slug}: ${quote(row.selectedText ?? row.sentenceText)}`,
    )
}
say("")
say(`## Needs a look`)
say("")
say(failures.length ? `${failures.length} without an analysis or a match, marked ✗ or ⚠ above.` : "Nothing failed.")

writeFileSync(join(outDir, "report.md"), report.join("\n") + "\n")
writeFileSync(
  proposalsPath,
  JSON.stringify(
    { promptVersion: PROMPT_VERSION, total, inserts, updates, tombstones, analyses: [...analyses.values()] },
    null,
    2,
  ) + "\n",
)
console.log(
  `\nreport: ${join(outDir, "report.md")}\nproposed writes (not applied): ${proposalsPath}\n` +
    `${inserts.length} inserts, ${updates.length} updates, ${tombstones.length} tombstones, ${analyses.size} analyses = ${total} rows`,
)
