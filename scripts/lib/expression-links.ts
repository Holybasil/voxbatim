import { readFileSync } from "node:fs"

import { promptText } from "../../shared/language.ts"
import { matchesSchema } from "../../shared/sentence-analysis.ts"

export const linkContract = JSON.parse(
  readFileSync(new URL("../../shared/expression-links.json", import.meta.url), "utf8"),
)

export const LINKS_VERSION = linkContract.version
export const RELATIONS = linkContract.relations
export const PER_RELATION = linkContract.perRelation
export const GENERATE_SYSTEM = promptText(linkContract.generate.system)
export const REVIEW_SYSTEM = promptText(linkContract.review.system)

interface Lemma {
  key: string
  display: string
  senses: string[]
  example: string
  firstSaved: string
}

interface Proposal {
  anchor: string
  other: string
  relation: string
  rank: number
  noteForAnchor: string
  noteForOther: string
}

interface LinkPair {
  a: string
  b: string
  relation: string
}

interface StoredLink extends LinkPair {
  rankForA: number | null
  rankForB: number | null
}

interface RankedLink extends LinkPair {
  noteForA: string
  noteForB: string
  rankForA: number | undefined
  rankForB: number | undefined
}

interface ReviewedPair {
  id: string
  reasoning: string
  verdict: string
  relation: string
  note_for_a: string
  note_for_b: string
}

export const ANCHORS_PER_CALL = 25
export const PAIRS_PER_CALL = 50
export const RANKS_PER_CALL = 40
export const NIGHTLY_MAX = 60
export const NIGHTLY_BATCH = 25
export const NIGHTLY_BUDGET_MS = 40 * 60_000
export const MAX_ATTEMPTS = 3
export const VERDICTS = ["keep", "relabel", "drop"]

export const orderedPair = (a, b) => (a < b ? [a, b] : [b, a])
export const pairId = (a, b) => orderedPair(a, b).join("\u0000")
export const sideId = (key, relation) => `${key}\u0000${relation}`

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

const oneLine = text =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()

export const chunk = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, at) => list.slice(at * size, at * size + size))

export const toLinkUnit = row => ({
  userId: String(row.user_id),
  kind: String(row.kind),
  sentenceText: String(row.sentence_text),
  lemmaKey: row.lemma_key ? String(row.lemma_key) : null,
  lemmaDisplay: row.lemma_display ? String(row.lemma_display) : null,
  senseZh: row.sense_zh ? String(row.sense_zh) : null,
  createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
})

export const lemmasOf = units => {
  const byKey = new Map()
  for (const unit of units) {
    if (unit.kind !== "selection" || !unit.lemmaKey) continue
    const entry = byKey.get(unit.lemmaKey) ?? { key: unit.lemmaKey, displays: [], senses: [], units: [] }
    if (unit.lemmaDisplay && !entry.displays.includes(unit.lemmaDisplay)) entry.displays.push(unit.lemmaDisplay)
    if (unit.senseZh && !entry.senses.includes(unit.senseZh)) entry.senses.push(unit.senseZh)
    entry.units.push(unit)
    byKey.set(unit.lemmaKey, entry)
  }
  return [...byKey.values()]
    .map(entry => ({
      key: entry.key,
      display: entry.displays[0] ?? entry.key,
      senses: entry.senses,
      example: [...entry.units].sort((a, b) => a.sentenceText.length - b.sentenceText.length)[0].sentenceText,
      firstSaved: entry.units.map(unit => unit.createdAt ?? "").sort(byText)[0],
    }))
    .sort((a, b) => byText(a.key, b.key))
}

export const collectionBlock = lemmas =>
  [
    "<expressions>",
    ...lemmas.map(l => [l.key, l.display, l.senses.join(" / ") || "—", oneLine(l.example)].join(" | ")),
    "</expressions>",
  ].join("\n")

export const generateSchema = (anchorKeys, allKeys) => {
  const neighbours = {
    type: "array",
    maxItems: PER_RELATION,
    items: {
      type: "object",
      additionalProperties: false,
      required: ["other", "note_for_anchor", "note_for_other"],
      properties: {
        other: { type: "string", enum: allKeys },
        note_for_anchor: { type: "string" },
        note_for_other: { type: "string" },
      },
    },
  }
  return {
    type: "object",
    additionalProperties: false,
    required: ["anchors"],
    properties: {
      anchors: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key", ...RELATIONS],
          properties: {
            key: { type: "string", enum: anchorKeys },
            ...Object.fromEntries(RELATIONS.map(relation => [relation, neighbours])),
          },
        },
      },
    },
  }
}

export const generateMessage = (block, anchorKeys) => [block, "<anchors>", ...anchorKeys, "</anchors>"].join("\n")

export const checkGeneration = (answer, anchorKeys, allKeys) => {
  if (!matchesSchema(answer, generateSchema(anchorKeys, allKeys)))
    throw new Error("the answer does not match the schema")
  const known = new Set(allKeys)
  const wanted = new Set(anchorKeys)
  const answered = new Set()
  const proposals: Proposal[] = []
  for (const entry of answer.anchors) {
    if (!wanted.has(entry.key) || answered.has(entry.key)) continue
    answered.add(entry.key)
    const used = new Set([entry.key])
    for (const relation of RELATIONS) {
      let rank = 0
      for (const item of entry[relation].slice(0, PER_RELATION)) {
        if (!known.has(item.other) || used.has(item.other)) continue
        used.add(item.other)
        rank += 1
        proposals.push({
          anchor: entry.key,
          other: item.other,
          relation,
          rank,
          noteForAnchor: item.note_for_anchor.trim(),
          noteForOther: item.note_for_other.trim(),
        })
      }
    }
  }
  const missing = anchorKeys.filter(key => !answered.has(key))
  if (missing.length) throw new Error(`the answer skips ${missing.length} anchor(s): ${missing.slice(0, 5).join(", ")}`)
  return proposals
}

export const mergeProposals = proposals => {
  const merged = new Map()
  for (const proposal of proposals) {
    const [a, b] = orderedPair(proposal.anchor, proposal.other)
    const id = pairId(a, b)
    const entry = merged.get(id) ?? { id, a, b, proposals: [] }
    entry.proposals.push(proposal)
    merged.set(id, entry)
  }
  return merged
}

const draftNote = (entry, side) => {
  const own = entry.proposals.find(p => p.anchor === side)
  if (own?.noteForAnchor) return own.noteForAnchor
  const theirs = entry.proposals.find(p => p.other === side)
  return theirs?.noteForOther ?? ""
}

export const reviewItems = (merged, oldLinks: LinkPair[] = []) => {
  const old = new Map(oldLinks.map(link => [pairId(link.a, link.b), link.relation]))
  const items = new Map()
  for (const entry of merged.values()) {
    items.set(entry.id, {
      id: entry.id,
      a: entry.a,
      b: entry.b,
      proposed: entry.proposals.map(p => ({ from: p.anchor === entry.a ? "a" : "b", relation: p.relation })),
      old: old.get(entry.id) ?? null,
      draftA: draftNote(entry, entry.a),
      draftB: draftNote(entry, entry.b),
    })
  }
  for (const link of oldLinks) {
    const [a, b] = orderedPair(link.a, link.b)
    const id = pairId(a, b)
    if (!items.has(id)) items.set(id, { id, a, b, proposed: [], old: link.relation, draftA: "", draftB: "" })
  }
  return [...items.values()].sort((x, y) => byText(x.id, y.id))
}

export const describeProposed = item => {
  const parts: string[] = []
  for (const relation of RELATIONS) {
    const sides = item.proposed.filter(p => p.relation === relation).map(p => p.from)
    if (sides.length === 2) parts.push(`${relation} (both sides)`)
    else if (sides.length === 1) parts.push(`${relation} (by ${sides[0]})`)
  }
  if (item.old) parts.push(`${item.old} (saved earlier)`)
  return parts.join(", ")
}

export const proposedRelations = item => [...new Set([...item.proposed.map(p => p.relation), item.old].filter(Boolean))]

export const reviewMessage = (block, items, ranks) =>
  [
    block,
    "<pairs>",
    ...items.map((item, at) =>
      [
        `p${at + 1}`,
        item.a,
        item.b,
        describeProposed(item),
        `drafts: on a: ${item.draftA || "—"}; on b: ${item.draftB || "—"}`,
      ].join(" | "),
    ),
    "</pairs>",
    "<rank>",
    ...ranks.map((rank, at) => [`r${at + 1}`, rank.key, rank.relation, rank.candidates.join("; ")].join(" | ")),
    "</rank>",
  ].join("\n")

const idList = (ids, items) => (ids.length ? { type: "array", items } : { type: "array", maxItems: 0, items })

export const reviewSchema = (pairCount, rankCount, allKeys) => {
  const pairIds = Array.from({ length: pairCount }, (_, at) => `p${at + 1}`)
  const rankIds = Array.from({ length: rankCount }, (_, at) => `r${at + 1}`)
  return {
    type: "object",
    additionalProperties: false,
    required: ["pairs", "rankings"],
    properties: {
      pairs: idList(pairIds, {
        type: "object",
        additionalProperties: false,
        required: ["id", "reasoning", "verdict", "relation", "note_for_a", "note_for_b"],
        properties: {
          id: pairIds.length ? { type: "string", enum: pairIds } : { type: "string" },
          reasoning: { type: "string" },
          verdict: { type: "string", enum: VERDICTS },
          relation: { type: "string", enum: RELATIONS },
          note_for_a: { type: "string" },
          note_for_b: { type: "string" },
        },
      }),
      rankings: idList(rankIds, {
        type: "object",
        additionalProperties: false,
        required: ["id", "order"],
        properties: {
          id: rankIds.length ? { type: "string", enum: rankIds } : { type: "string" },
          order: { type: "array", items: { type: "string", enum: allKeys } },
        },
      }),
    },
  }
}

export const checkReview = (answer, items, ranks, allKeys) => {
  if (!matchesSchema(answer, reviewSchema(items.length, ranks.length, allKeys)))
    throw new Error("the review does not match the schema")
  const byLocal = new Map<string, ReviewedPair>(answer.pairs.map(entry => [entry.id, entry]))
  const verdicts = new Map()
  items.forEach((item, at) => {
    const entry = byLocal.get(`p${at + 1}`)
    if (!entry) throw new Error(`the review skips pair ${item.a} / ${item.b}`)
    let verdict = entry.verdict
    if (verdict === "keep" && !proposedRelations(item).includes(entry.relation)) verdict = "relabel"
    if (verdict === "relabel" && proposedRelations(item).length === 1 && proposedRelations(item)[0] === entry.relation)
      verdict = "keep"
    const noteForA = verdict === "drop" ? "" : entry.note_for_a.trim()
    const noteForB = verdict === "drop" ? "" : entry.note_for_b.trim()
    if (verdict !== "drop" && (!noteForA || !noteForB))
      throw new Error(`the review keeps ${item.a} / ${item.b} without both notes`)
    verdicts.set(item.id, { verdict, relation: entry.relation, noteForA, noteForB, reasoning: entry.reasoning.trim() })
  })
  const byRank = new Map<string, string[]>(answer.rankings.map(entry => [entry.id, entry.order]))
  const orders = new Map()
  ranks.forEach((rank, at) => {
    const given = byRank.get(`r${at + 1}`) ?? []
    const pool = new Set(rank.candidates)
    const order = [...new Set(given.filter(key => pool.has(key)))]
    orders.set(rank.side, [...order, ...rank.candidates.filter(key => !order.includes(key))])
  })
  return { verdicts, orders }
}

export class LinkingFailed extends Error {
  declare failed: { label: string; error: string }[]

  constructor(failed: { label: string; error: string }[]) {
    super(
      `${failed.length} call(s) failed ${MAX_ATTEMPTS} times: ${failed.map(f => `${f.label} (${f.error})`).join("; ")}`,
    )
    this.failed = failed
  }
}

export const runJobs = async (
  jobs,
  { concurrency = 1, log = () => {} }: { concurrency?: number; log?: (message: string) => void } = {},
) => {
  const results = new Array(jobs.length)
  const failed: { label: string; error: string }[] = []
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const at = next++
      const job = jobs[at]
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          results[at] = await job.run()
          break
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log(`${job.label}: attempt ${attempt}/${MAX_ATTEMPTS} failed: ${message}`)
          if (attempt === MAX_ATTEMPTS) failed.push({ label: job.label, error: message })
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker))
  if (failed.length) throw new LinkingFailed(failed)
  return results
}

export const generate = async ({ block, allKeys, anchors, ask, log, concurrency }) => {
  const batches = chunk(anchors, ANCHORS_PER_CALL)
  const jobs = batches.map((batch, at) => {
    const label = `generate ${at + 1}/${batches.length}`
    return {
      label,
      run: async () => {
        const check = value => checkGeneration(value, batch, allKeys)
        return check(
          await ask({
            label,
            system: GENERATE_SYSTEM,
            message: generateMessage(block, batch),
            schema: generateSchema(batch, allKeys),
            check,
          }),
        )
      },
    }
  })
  return (await runJobs(jobs, { concurrency, log })).flat()
}

export const review = async ({ block, allKeys, items, ranks, ask, log, concurrency }) => {
  const pairBatches = chunk(items, PAIRS_PER_CALL).map(batch => ({ items: batch, ranks: [] }))
  const rankBatches = chunk(ranks, RANKS_PER_CALL)
  if (pairBatches.length && rankBatches.length) pairBatches.at(-1)!.ranks = rankBatches.shift()
  const batches = [...pairBatches, ...rankBatches.map(batch => ({ items: [], ranks: batch }))]
  const jobs = batches.map((batch, at) => {
    const label = `review ${at + 1}/${batches.length}`
    return {
      label,
      run: async () => {
        const check = value => checkReview(value, batch.items, batch.ranks, allKeys)
        return check(
          await ask({
            label,
            system: REVIEW_SYSTEM,
            message: reviewMessage(block, batch.items, batch.ranks),
            schema: reviewSchema(batch.items.length, batch.ranks.length, allKeys),
            check,
          }),
        )
      },
    }
  })
  const verdicts = new Map()
  const orders = new Map()
  for (const result of await runJobs(jobs, { concurrency, log })) {
    for (const [id, verdict] of result.verdicts) verdicts.set(id, verdict)
    for (const [side, order] of result.orders) orders.set(side, order)
  }
  return { verdicts, orders }
}

export const keptPairs = (items, verdicts) =>
  items.flatMap(item => {
    const verdict = verdicts.get(item.id)
    if (!verdict || verdict.verdict === "drop") return []
    return [
      {
        id: item.id,
        a: item.a,
        b: item.b,
        relation: verdict.relation,
        noteForA: verdict.noteForA,
        noteForB: verdict.noteForB,
        old: item.old !== null,
      },
    ]
  })

const freshOrder = (key, relation, proposals) => {
  const rankOf = (anchor, other) =>
    proposals.find(p => p.anchor === anchor && p.other === other && p.relation === relation)?.rank ?? Infinity
  return (x, y) => {
    const own = [rankOf(key, x.other), rankOf(key, y.other)]
    const theirs = [rankOf(x.other, key), rankOf(y.other, key)]
    const both = [own[0] < Infinity && theirs[0] < Infinity, own[1] < Infinity && theirs[1] < Infinity]
    return (
      Number(both[1]) - Number(both[0]) ||
      own[0] - own[1] ||
      theirs[0] - theirs[1] ||
      Number(y.old) - Number(x.old) ||
      byText(x.other, y.other)
    )
  }
}

const sidesOf = (pairs, existing, proposals) => {
  const sides = new Map()
  const sideOf = (key, relation) => {
    const id = sideId(key, relation)
    const side = sides.get(id) ?? { id, key, relation, existing: [], fresh: [] }
    sides.set(id, side)
    return side
  }
  for (const pair of pairs) {
    sideOf(pair.a, pair.relation).fresh.push({ other: pair.b, old: pair.old })
    sideOf(pair.b, pair.relation).fresh.push({ other: pair.a, old: pair.old })
  }
  for (const row of existing) {
    for (const [key, other, rank] of [
      [row.a, row.b, row.rankForA],
      [row.b, row.a, row.rankForB],
    ]) {
      const id = sideId(key, row.relation)
      if (sides.has(id)) sides.get(id).existing.push({ other, rank: rank ?? null })
    }
  }
  for (const side of sides.values()) {
    side.existing.sort((x, y) => (x.rank ?? Infinity) - (y.rank ?? Infinity) || byText(x.other, y.other))
    side.fresh.sort(freshOrder(side.key, side.relation, proposals))
    side.base = [...side.existing.map(entry => entry.other), ...side.fresh.map(entry => entry.other)]
  }
  return sides
}

export const rankRequests = (
  pairs,
  {
    existing = [],
    proposals = [],
    onlyKeys = null,
  }: { existing?: StoredLink[]; proposals?: Proposal[]; onlyKeys?: Set<string> | null } = {},
) =>
  [...sidesOf(pairs, existing, proposals).values()]
    .filter(side => side.base.length > PER_RELATION && (onlyKeys === null || onlyKeys.has(side.key)))
    .map(side => ({
      side: side.id,
      key: side.key,
      relation: side.relation,
      candidates: [...side.existing.slice(0, PER_RELATION).map(entry => entry.other), ...side.fresh.map(e => e.other)],
    }))

export const assignRanks = (
  pairs,
  {
    existing = [],
    proposals = [],
    orders = new Map(),
  }: { existing?: StoredLink[]; proposals?: Proposal[]; orders?: Map<string, string[]> } = {},
) => {
  const place = live => {
    const sides = sidesOf(live, existing, proposals)
    const rankOf = new Map()
    for (const side of sides.values()) {
      const given = orders.get(side.id) ?? []
      const order = [...new Set(given.filter(key => side.base.includes(key)))]
      const final = [...order, ...side.base.filter(key => !order.includes(key))]
      final.forEach((other, at) => rankOf.set(`${side.id}\u0000${other}`, at + 1))
    }
    const rank = (key, relation, other) => rankOf.get(`${sideId(key, relation)}\u0000${other}`)
    return { sides, rank }
  }
  let placed = place(pairs)
  const cut = pairs.filter(
    pair =>
      !pair.old &&
      placed.rank(pair.a, pair.relation, pair.b) > PER_RELATION &&
      placed.rank(pair.b, pair.relation, pair.a) > PER_RELATION,
  )
  const live = cut.length ? pairs.filter(pair => !cut.includes(pair)) : pairs
  if (cut.length) placed = place(live)
  const rows = live.map(pair => ({
    a: pair.a,
    b: pair.b,
    relation: pair.relation,
    noteForA: pair.noteForA,
    noteForB: pair.noteForB,
    rankForA: placed.rank(pair.a, pair.relation, pair.b),
    rankForB: placed.rank(pair.b, pair.relation, pair.a),
  }))
  const updates = existing.flatMap(row => {
    const rankForA = placed.sides.has(sideId(row.a, row.relation))
      ? placed.rank(row.a, row.relation, row.b)
      : row.rankForA
    const rankForB = placed.sides.has(sideId(row.b, row.relation))
      ? placed.rank(row.b, row.relation, row.a)
      : row.rankForB
    return rankForA === row.rankForA && rankForB === row.rankForB
      ? []
      : [{ a: row.a, b: row.b, relation: row.relation, rankForA, rankForB }]
  })
  return { rows, updates, cut }
}

const linkSetup = lemmas => ({ block: collectionBlock(lemmas), allKeys: lemmas.map(lemma => lemma.key) })

export const relinkAll = async ({
  lemmas,
  oldLinks,
  ask,
  log = (() => {}) as (message: string) => void,
  concurrency = 1,
}) => {
  const { block, allKeys } = linkSetup(lemmas)
  const saved = new Set(allKeys)
  const liveOld = oldLinks.filter(link => saved.has(link.a) && saved.has(link.b) && RELATIONS.includes(link.relation))
  const proposals = await generate({ block, allKeys, anchors: allKeys, ask, log, concurrency })
  const items = reviewItems(mergeProposals(proposals), liveOld)
  const { verdicts } = await review({ block, allKeys, items, ranks: [], ask, log, concurrency })
  const kept = keptPairs(items, verdicts)
  const ranks = rankRequests(kept, { proposals })
  const { orders } = ranks.length
    ? await review({ block, allKeys, items: [], ranks, ask, log, concurrency })
    : { orders: new Map() }
  const { rows, cut } = assignRanks(kept, { proposals, orders })
  return { proposals, items, verdicts, rows, cut, liveOld, staleOld: oldLinks.filter(link => !liveOld.includes(link)) }
}

export const uncheckedLemmas = (lemmas, checkedKeys, cap = NIGHTLY_MAX) => {
  const checked = new Set(checkedKeys)
  return lemmas
    .filter(lemma => !checked.has(lemma.key))
    .sort((x, y) => byText(x.firstSaved ?? "", y.firstSaved ?? "") || byText(x.key, y.key))
    .slice(0, cap)
    .map(lemma => lemma.key)
}

export const linkNew = async ({
  lemmas,
  anchors,
  existing,
  ask,
  log = (() => {}) as (message: string) => void,
  concurrency = 1,
}) => {
  const { block, allKeys } = linkSetup(lemmas)
  const saved = new Set(allKeys)
  const live = existing.filter(row => saved.has(row.a) && saved.has(row.b))
  const known = new Set(live.map(row => pairId(row.a, row.b)))
  const proposals = await generate({ block, allKeys, anchors, ask, log, concurrency })
  const merged = new Map([...mergeProposals(proposals)].filter(([id]) => !known.has(id)))
  const items = reviewItems(merged, [])
  const anchorSet = new Set(anchors)
  const settled = new Set<string>(allKeys.filter(key => !anchorSet.has(key)))
  const guessed = items.flatMap(item =>
    [...new Set(item.proposed.map(p => p.relation))].map(relation => ({ ...item, relation, old: false })),
  )
  const ranks = rankRequests(guessed, { existing: live, proposals, onlyKeys: settled })
  const { verdicts, orders } = await review({ block, allKeys, items, ranks, ask, log, concurrency })
  const kept = keptPairs(items, verdicts)
  const missed = rankRequests(kept, { existing: live, proposals, onlyKeys: settled }).filter(
    request => !orders.has(request.side),
  )
  if (missed.length) {
    const more = await review({ block, allKeys, items: [], ranks: missed, ask, log, concurrency })
    for (const [side, order] of more.orders) orders.set(side, order)
  }
  const { rows, updates, cut } = assignRanks(kept, { existing: live, proposals, orders })
  return { proposals, items, verdicts, rows, updates, cut, marks: [...anchors] }
}

interface RankChange {
  a: string
  b: string
  rankForA?: number | null
  rankForB?: number | null
}

export const overlayLinks = (
  stored: StoredLink[],
  outcomes: { rows: (RankChange & { relation: string })[]; updates: RankChange[] }[],
) => {
  const byPair = new Map<string, StoredLink>(stored.map(row => [pairId(row.a, row.b), { ...row }]))
  for (const outcome of outcomes) {
    for (const row of outcome.rows)
      byPair.set(pairId(row.a, row.b), {
        a: row.a,
        b: row.b,
        relation: row.relation,
        rankForA: row.rankForA ?? null,
        rankForB: row.rankForB ?? null,
      })
    for (const update of outcome.updates) {
      const row = byPair.get(pairId(update.a, update.b))
      if (row) Object.assign(row, { rankForA: update.rankForA ?? null, rankForB: update.rankForB ?? null })
    }
  }
  return [...byPair.values()]
}

export const linkNight = async ({
  lemmas,
  anchors,
  readExisting,
  write,
  ask,
  now,
  deadline,
  log = (() => {}) as (message: string) => void,
  concurrency = 1,
}) => {
  const batches = chunk(anchors, NIGHTLY_BATCH)
  const done: Awaited<ReturnType<typeof linkNew>>[] = []
  const failures: { batch: number; anchors: string[]; error: string }[] = []
  let left = 0
  for (const [at, batch] of batches.entries()) {
    if (now() >= deadline) {
      left = batches.slice(at).flat().length
      log(`${left} expression(s) left for tomorrow`)
      break
    }
    const label = `batch ${at + 1}/${batches.length}`
    try {
      const existing = overlayLinks(await readExisting(), done)
      const outcome = await linkNew({ lemmas, anchors: batch, existing, ask, log, concurrency })
      await write(outcome)
      done.push(outcome)
      log(
        `${label}: ${batch.length} expression(s), ${outcome.rows.length} relation(s), ${outcome.updates.length} rank change(s)`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push({ batch: at + 1, anchors: batch, error: message })
      log(`${label} failed, nothing written or marked for it: ${message}`)
    }
  }
  return { done, failures, left, failed: failures.length > 0 }
}

export const diffLinks = (liveOld, verdicts, rows) => {
  const old = new Map<string, LinkPair>(liveOld.map(link => [pairId(link.a, link.b), link]))
  const added: RankedLink[] = []
  const kept: RankedLink[] = []
  const relabelled: (RankedLink & { from: string })[] = []
  for (const row of rows) {
    const before = old.get(pairId(row.a, row.b))
    if (!before) added.push(row)
    else if (before.relation === row.relation) kept.push(row)
    else relabelled.push({ ...row, from: before.relation })
  }
  const dropped = liveOld
    .filter(link => verdicts.get(pairId(link.a, link.b))?.verdict === "drop")
    .map(link => ({ ...link, reasoning: verdicts.get(pairId(link.a, link.b)).reasoning }))
  return { added, kept, relabelled, dropped }
}

export const sampleRows = (rows, count = 10) => {
  if (rows.length <= count) return rows
  const step = rows.length / count
  return Array.from({ length: count }, (_, at) => rows[Math.floor(at * step)])
}

export const relinkReport = ({ lemmas, diff, rows, cut, staleOld, total, command, generatedAt, model }) => {
  const byKey = new Map<string, Lemma>(lemmas.map(lemma => [lemma.key, lemma]))
  const name = key => `**${byKey.get(key)?.display ?? key}**`
  const lines: string[] = []
  const say = line => lines.push(line)
  const counts = RELATIONS.map(r => `${r} ${rows.filter(row => row.relation === r).length}`).join(", ")
  const linked = new Set<string>(rows.flatMap(row => [row.a, row.b]))

  say("# Relations between saved expressions, found again (dry run)")
  say("")
  say(`Written ${generatedAt} UTC · prompt v${LINKS_VERSION} · model ${model ?? "opus"}`)
  say("")
  say(
    `${lemmas.length} expressions, ${rows.length} relations after the review (${counts}); ${linked.size} expressions have at least one.`,
  )
  say("This run only read the database.")
  say("")
  say(`**Applying writes ${total} rows:**`)
  say("")
  say(`- ${diff.added.length} new`)
  say(`- ${diff.kept.length} old ones kept (both notes added)`)
  say(`- ${diff.relabelled.length} change kind`)
  say(`- ${diff.dropped.length} old ones deleted (the review found them wrong)`)
  say(`- ${lemmas.length} expressions marked as looked at`)
  if (cut.length) say(`- ${cut.length} more rank below fourth on both sides and are not written`)
  if (staleOld.length) say(`- ${staleOld.length} old ones name an expression no longer saved and are left alone`)
  say("")
  say(`If it looks right, run: \`${command}\``)
  say("")
  say("## Ten samples")
  say("")
  for (const row of sampleRows(rows)) {
    say(`- ${name(row.a)} ↔ ${name(row.b)} · ${row.relation}`)
    say(`  - on ${byKey.get(row.a)?.display ?? row.a}: ${row.noteForA}`)
    say(`  - on ${byKey.get(row.b)?.display ?? row.b}: ${row.noteForB}`)
  }
  say("")
  say("## Old relations to delete")
  say("")
  if (!diff.dropped.length) say("None.")
  for (const link of diff.dropped) say(`- ${name(link.a)} ↔ ${name(link.b)} (was ${link.relation}): ${link.reasoning}`)
  say("")
  say("## Old relations that change kind")
  say("")
  if (!diff.relabelled.length) say("None.")
  for (const row of diff.relabelled) say(`- ${name(row.a)} ↔ ${name(row.b)}: ${row.from} → ${row.relation}`)
  say("")
  say("## Expressions saved with more than one meaning")
  say("")
  say("Relations are found by word and not by meaning, so these deserve a closer look.")
  say("")
  const polysemous = lemmas.filter(lemma => lemma.senses.length > 1)
  if (!polysemous.length) say("None.")
  for (const lemma of polysemous) {
    const mine = rows.filter(row => row.a === lemma.key || row.b === lemma.key)
    say(`- ${name(lemma.key)} (${lemma.senses.join(" / ")}): ${mine.length} relations`)
  }
  say("")
  say("## Expressions that had no relation before")
  say("")
  const before = new Set([...diff.kept, ...diff.relabelled, ...diff.dropped].flatMap(row => [row.a, row.b]))
  const fresh = [...linked].filter(key => !before.has(key)).sort(byText)
  say(fresh.length ? fresh.map(key => byKey.get(key)?.display ?? key).join(", ") : "None.")
  say("")
  return lines.join("\n")
}

export const upsertParams = (userId, rows) => [
  userId,
  rows.map(row => row.a),
  rows.map(row => row.b),
  rows.map(row => row.relation),
  rows.map(row => row.noteForA),
  rows.map(row => row.noteForB),
  rows.map(row => row.rankForA ?? null),
  rows.map(row => row.rankForB ?? null),
]

export const UPSERT_LINKS = `insert into expression_links
  (user_id, lemma_a, lemma_b, relation, note_for_a, note_for_b, rank_for_a, rank_for_b)
select $1::text, * from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[])
on conflict (user_id, lemma_a, lemma_b) do update set relation = excluded.relation,
  note_for_a = excluded.note_for_a, note_for_b = excluded.note_for_b,
  rank_for_a = excluded.rank_for_a, rank_for_b = excluded.rank_for_b`

export const UPDATE_RANKS = `update expression_links l set rank_for_a = u.rank_for_a, rank_for_b = u.rank_for_b
from unnest($2::text[], $3::text[], $4::int[], $5::int[]) as u(lemma_a, lemma_b, rank_for_a, rank_for_b)
where l.user_id = $1 and l.lemma_a = u.lemma_a and l.lemma_b = u.lemma_b`

export const DELETE_LINKS = `delete from expression_links l using unnest($2::text[], $3::text[]) as d(lemma_a, lemma_b)
where l.user_id = $1 and l.lemma_a = d.lemma_a and l.lemma_b = d.lemma_b`

export const MARK_CHECKED = `insert into expression_link_checks (user_id, lemma_key)
select $1::text, unnest($2::text[])
on conflict (user_id, lemma_key) do update set checked_at = now()`

export const nightlyWrites = (userId, outcome) => [
  ...(outcome.rows.length ? [{ text: UPSERT_LINKS, params: upsertParams(userId, outcome.rows) }] : []),
  ...(outcome.updates.length
    ? [
        {
          text: UPDATE_RANKS,
          params: [
            userId,
            outcome.updates.map(row => row.a),
            outcome.updates.map(row => row.b),
            outcome.updates.map(row => row.rankForA ?? null),
            outcome.updates.map(row => row.rankForB ?? null),
          ],
        },
      ]
    : []),
  ...(outcome.marks.length ? [{ text: MARK_CHECKED, params: [userId, outcome.marks] }] : []),
]
