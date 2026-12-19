#!/usr/bin/env node

/**
 * Find the relations between all of one learner's saved expressions again, across the whole collection.
 *
 *   node --env-file=.env.local scripts/relink.ts --dry-run --out <dir> [--fresh]
 *   node --env-file=.env.local scripts/relink.ts --apply --out <dir> --confirm <rows>
 *
 * `--dry-run` reads `units` through `unitsQuery` and the current `expression_links`, asks `claude -p`
 * (opus) to propose neighbours in batches of anchors, then asks it again to review every proposed and
 * every existing pair, and to order any side with more than four. It writes `report.md` and
 * `proposals.json` to `<dir>` and nothing to the database. Every answer is cached under `<dir>/calls`;
 * a run that failed resumes from there, and `--fresh` asks everything again.
 *
 * `--apply` writes exactly `<dir>/proposals.json`, and only when `--confirm` repeats the row count the
 * dry run printed, the stored relations are the ones the dry run read, and every expression it names is
 * still saved. It first saves `export-db.ts --json` to `<dir>/backup.json`, then in one transaction
 * deletes only the old relations the report names, writes the rest with both notes and ranks, and marks
 * the expressions the dry run looked at in `expression_link_checks`. Expressions saved later are linked
 * by `scripts/mentor/daily.ts`.
 */
import { neon } from "@neondatabase/serverless"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { NO_TOKENS, addTokens, formatTokens, runClaude } from "./lib/claude-cli.ts"
import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import {
  DELETE_LINKS,
  LINKS_VERSION,
  MARK_CHECKED,
  RELATIONS,
  UPSERT_LINKS,
  diffLinks,
  lemmasOf,
  relinkAll,
  relinkReport,
  toLinkUnit,
  upsertParams,
} from "./lib/expression-links.ts"
import { unitsQuery } from "./lib/unit-anchors.ts"

const MODEL_TIMEOUT_MS = 15 * 60_000
const CONCURRENCY = 3

const args = process.argv.slice(2)
const valueOf = flag => {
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

const user = valueOf("--user")
if (args.includes("--user") && !user) fail("--user <sub> needs a sub")
const urlProblem = checkDatabaseUrl(process.env.DATABASE_URL, "scripts/relink.ts")
if (urlProblem) fail(urlProblem)
const sql = neon(process.env.DATABASE_URL!)

const query = async (text, params) => {
  try {
    return await sql.query(text, params)
  } catch (error) {
    fail(`failed: ${describe(error)}`)
  }
}

const readUnits = async () => {
  const { text, params } = unitsQuery([], user === null ? null : [user])
  return (await query(text, params)).map(toLinkUnit)
}

const onlyUser = units => {
  const users = [...new Set(units.map(unit => unit.userId))]
  if (users.length !== 1) fail(`expected the saves of one user, found ${users.length}; name one with --user <sub>`)
  return users[0]
}

const readLinks = async userId =>
  (await query("select lemma_a, lemma_b, relation from expression_links where user_id = $1", [userId])).map(row => ({
    a: String(row.lemma_a),
    b: String(row.lemma_b),
    relation: String(row.relation),
  }))

const snapshotOf = links => links.map(link => [link.a, link.b, link.relation].join("\u0000")).sort()

const proposalsPath = join(outDir, "proposals.json")

if (apply) {
  if (!existsSync(proposalsPath)) fail(`no ${proposalsPath}; run --dry-run first`)
  const plan = JSON.parse(readFileSync(proposalsPath, "utf8"))
  if (plan.version !== LINKS_VERSION)
    fail(`proposals are from prompt v${plan.version}, current is v${LINKS_VERSION}; run --dry-run again`)
  if (Number(valueOf("--confirm")) !== plan.total)
    fail(`--confirm must repeat the row count the dry run printed (${plan.total})`)

  const units = await readUnits()
  const userId = onlyUser(units)
  if (userId !== plan.userId) fail("the proposals were made for another user id")
  const now = snapshotOf(await readLinks(userId))
  if (JSON.stringify(now) !== JSON.stringify(plan.oldSnapshot))
    fail("the stored relations changed since the dry run; run the dry run again")
  const live = new Set(lemmasOf(units).map(lemma => lemma.key))
  const named = [...plan.marks, ...plan.upserts.flatMap(row => [row.a, row.b])]
  const gone = [...new Set(named.filter(key => !live.has(key)))]
  if (gone.length) fail(`these expressions are no longer saved, run the dry run again: ${gone.join(", ")}`)

  const backupPath = join(outDir, "backup.json")
  const fd = openSync(backupPath, "w")
  const exported = spawnSync(process.execPath, ["scripts/export-db.ts", "--json"], {
    stdio: ["ignore", fd, "inherit"],
    env: process.env,
  })
  closeSync(fd)
  if (exported.status !== 0) fail(`export-db.ts failed (exit ${exported.status}); nothing written`)
  let backup
  try {
    backup = JSON.parse(readFileSync(backupPath, "utf8"))
  } catch {
    fail(`${backupPath} is not JSON; nothing written`)
  }
  if (!statSync(backupPath).size || !Array.isArray(backup?.tables?.expression_links))
    fail(`${backupPath} holds no expression_links; nothing written`)
  console.log(`backup: ${backupPath} (${backup.tables.expression_links.length} relations before)`)

  console.log(
    `writing: delete ${plan.deletes.length}, upsert ${plan.upserts.length}, mark ${plan.marks.length} in one transaction`,
  )
  await sql
    .transaction([
      ...(plan.deletes.length
        ? [sql.query(DELETE_LINKS, [userId, plan.deletes.map(link => link.a), plan.deletes.map(link => link.b)])]
        : []),
      ...(plan.upserts.length ? [sql.query(UPSERT_LINKS, upsertParams(userId, plan.upserts))] : []),
      sql.query(MARK_CHECKED, [userId, plan.marks]),
    ])
    .catch(error => fail(`failed, nothing written: ${describe(error)}`))

  const [{ n }] = await query(
    `select count(*)::int as n from expression_links l
     join unnest($2::text[], $3::text[]) as w(lemma_a, lemma_b) on l.lemma_a = w.lemma_a and l.lemma_b = w.lemma_b
     where l.user_id = $1 and (coalesce(l.note_for_a, '') = '' or coalesce(l.note_for_b, '') = '')`,
    [userId, plan.upserts.map(row => row.a), plan.upserts.map(row => row.b)],
  )
  if (n > 0) fail(`written, but ${n} relation(s) have an empty note; look at them before anyone opens the page`)
  console.log("done: every written relation has both notes")
  process.exit(0)
}

const units = await readUnits()
const userId = onlyUser(units)
const lemmas = lemmasOf(units)
const oldLinks = await readLinks(userId)

mkdirSync(join(outDir, "calls"), { recursive: true })
const fresh = args.includes("--fresh")
let tokens = NO_TOKENS
const models = new Set()
let asked = 0
let reused = 0

const ask = async ({ label, system, message, schema, check }) => {
  const hash = createHash("sha256")
    .update(JSON.stringify([LINKS_VERSION, system, message, schema]))
    .digest("hex")
    .slice(0, 24)
  const path = join(outDir, "calls", `${hash}.json`)
  if (!fresh && existsSync(path)) {
    const cached = JSON.parse(readFileSync(path, "utf8"))
    try {
      check(cached.value)
      if (cached.model) models.add(cached.model)
      reused += 1
      return cached.value
    } catch (error) {
      console.log(`  ${label}: cached answer fails its check (${(error as Error).message}); asking again`)
      rmSync(path)
    }
  }
  const reply = await runClaude(message, {
    systemPrompt: system,
    jsonSchema: schema,
    timeoutMs: MODEL_TIMEOUT_MS,
  })
  tokens = addTokens(tokens, reply.tokens)
  if (reply.model) models.add(reply.model)
  console.log(`  ${label}: ${formatTokens(reply.tokens)}`)
  if (!reply.structured) throw new Error("no structured answer")
  check(reply.structured)
  asked += 1
  writeFileSync(
    path,
    JSON.stringify({ label, model: reply.model, tokens: reply.tokens, value: reply.structured }, null, 2) + "\n",
  )
  return reply.structured
}

console.log(`${lemmas.length} expressions, ${oldLinks.length} stored relations; asking claude -p (opus)`)
const result = await relinkAll({
  lemmas,
  oldLinks,
  ask,
  log: line => console.log(`  ${line}`),
  concurrency: CONCURRENCY,
}).catch(error => fail(`${error.message}\nanswers so far are cached in ${join(outDir, "calls")}; run again`))
console.log(`${asked} call(s) asked, ${reused} reused · ${formatTokens(tokens)}`)

const diff = diffLinks(result.liveOld, result.verdicts, result.rows)
const marks = lemmas.map(lemma => lemma.key)
const deletes = diff.dropped.map(link => ({ a: link.a, b: link.b, relation: link.relation }))
const total = deletes.length + result.rows.length + marks.length
const model = [...models].sort().join("+") || null
const command = `node --env-file=.env.local scripts/relink.ts --apply --out ${outDir} --confirm ${total}`

writeFileSync(
  join(outDir, "report.md"),
  relinkReport({
    lemmas,
    diff,
    rows: result.rows,
    cut: result.cut,
    staleOld: result.staleOld,
    total,
    command,
    generatedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
    model,
  }) + "\n",
)
writeFileSync(
  proposalsPath,
  JSON.stringify(
    {
      version: LINKS_VERSION,
      userId,
      model,
      total,
      oldSnapshot: snapshotOf(oldLinks),
      marks,
      deletes,
      upserts: result.rows,
      verdicts: result.items.map(item => ({ a: item.a, b: item.b, old: item.old, ...result.verdicts.get(item.id) })),
    },
    null,
    2,
  ) + "\n",
)
console.log(
  `\nreport: ${join(outDir, "report.md")}\nproposed writes (not applied): ${proposalsPath}\n` +
    `${result.rows.length} relations (${RELATIONS.map(r => `${r} ${result.rows.filter(row => row.relation === r).length}`).join(", ")}), ` +
    `delete ${deletes.length}, mark ${marks.length} = ${total} rows`,
)
