import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  ANCHORS_PER_CALL,
  LinkingFailed,
  MARK_CHECKED,
  NIGHTLY_BATCH,
  PER_RELATION,
  RELATIONS,
  UPDATE_RANKS,
  UPSERT_LINKS,
  assignRanks,
  checkGeneration,
  checkReview,
  collectionBlock,
  diffLinks,
  generateSchema,
  lemmasOf,
  linkNew,
  linkNight,
  mergeProposals,
  nightlyWrites,
  overlayLinks,
  pairId,
  rankRequests,
  relinkAll,
  relinkReport,
  reviewItems,
  reviewMessage,
  runJobs,
  sideId,
  uncheckedLemmas,
} from "./expression-links.ts"

type Outcome = Awaited<ReturnType<typeof linkNew>>
interface FakeAskOptions {
  neighbours?: Record<string, object>
  verdict?: (a: string, b: string) => string
  relabel?: (a: string, b: string) => string | null
  fail?: (label: string) => boolean
}

const empty = () => Object.fromEntries(RELATIONS.map(r => [r, []]))
const item = (other, note = "注") => ({ other, note_for_anchor: `${note}A`, note_for_other: `${note}O` })
const lemma = (key, firstSaved = "2026-11-01") => ({ key, display: key, senses: ["义"], example: "x", firstSaved })

describe("lemmasOf", () => {
  it("groups by lemma key, skips whole sentences, picks the shortest sentence and the first save", () => {
    const lemmas = lemmasOf([
      { kind: "selection", lemmaKey: "b", lemmaDisplay: "B", senseZh: "一", sentenceText: "Long one.", createdAt: "2" },
      { kind: "selection", lemmaKey: "b", lemmaDisplay: "B", senseZh: "二", sentenceText: "Short", createdAt: "1" },
      { kind: "sentence", lemmaKey: null, sentenceText: "x" },
      { kind: "selection", lemmaKey: "a", lemmaDisplay: null, senseZh: null, sentenceText: "A.", createdAt: "3" },
    ])
    assert.deepEqual(
      lemmas.map(l => [l.key, l.display, l.senses, l.example, l.firstSaved]),
      [
        ["a", "a", [], "A.", "3"],
        ["b", "B", ["一", "二"], "Short", "1"],
      ],
    )
    assert.equal(collectionBlock(lemmas), "<expressions>\na | a | — | A.\nb | B | 一 / 二 | Short\n</expressions>")
  })
})

describe("checkGeneration", () => {
  const all = ["a", "b", "c", "d", "e", "f", "g"]

  it("limits ids to the collection and the anchors through the schema", () => {
    const schema = generateSchema(["a"], all)
    const anchor = schema.properties.anchors.items.properties as typeof schema.properties.anchors.items.properties & {
      near: { maxItems: number; items: { properties: { other: { enum: string[] } } } }
    }
    assert.deepEqual(anchor.key.enum, ["a"])
    assert.deepEqual(anchor.near.items.properties.other.enum, all)
    assert.equal(anchor.near.maxItems, PER_RELATION)
  })

  it("ranks by position, skips itself and a second mention, keeps at most four", () => {
    const proposals = checkGeneration(
      {
        anchors: [
          { key: "a", ...empty(), near: [item("a"), item("b"), item("c"), item("d"), item("e"), item("f")] },
          { key: "b", ...empty(), contrast: [item("c")], related: [item("c")] },
        ],
      },
      ["a", "b"],
      all,
    )
    assert.deepEqual(
      proposals.map(p => [p.anchor, p.other, p.relation, p.rank]),
      [
        ["a", "b", "near", 1],
        ["a", "c", "near", 2],
        ["a", "d", "near", 3],
        ["b", "c", "related", 1],
      ],
    )
  })

  it("refuses an answer that skips an anchor or names a key outside the collection", () => {
    assert.throws(() => checkGeneration({ anchors: [{ key: "a", ...empty() }] }, ["a", "b"], all), /skips 1/)
    assert.throws(
      () => checkGeneration({ anchors: [{ key: "a", ...empty(), near: [item("zzz")] }] }, ["a"], all),
      /schema/,
    )
  })
})

const proposal = (anchor, other, relation, rank = 1) => ({
  anchor,
  other,
  relation,
  rank,
  noteForAnchor: `${anchor}看${other}`,
  noteForOther: `${other}看${anchor}`,
})

describe("reviewItems", () => {
  it("merges both directions into one ordered pair and adds old links nobody proposed", () => {
    const items = reviewItems(
      mergeProposals([proposal("b", "a", "near"), proposal("a", "b", "related"), proposal("c", "a", "near")]),
      [
        { a: "a", b: "b", relation: "confusable" },
        { a: "d", b: "e", relation: "near" },
      ],
    )
    assert.deepEqual(
      items.map(i => [i.a, i.b, i.proposed, i.old, i.draftA, i.draftB]),
      [
        [
          "a",
          "b",
          [
            { from: "b", relation: "near" },
            { from: "a", relation: "related" },
          ],
          "confusable",
          "a看b",
          "b看a",
        ],
        ["a", "c", [{ from: "b", relation: "near" }], null, "a看c", "c看a"],
        ["d", "e", [], "near", "", ""],
      ],
    )
    const message = reviewMessage("<expressions>\n</expressions>", items, [
      { side: "s", key: "a", relation: "near", candidates: ["b", "c"] },
    ])
    assert.match(message, /p1 \| a \| b \| near \(by b\), related \(by a\), confusable \(saved earlier\)/)
    assert.match(message, /<rank>\nr1 \| a \| near \| b; c\n<\/rank>/)
  })
})

describe("checkReview", () => {
  const items = reviewItems(mergeProposals([proposal("a", "b", "near"), proposal("a", "c", "near")]))
  const entry = (id, verdict, relation, notes = ["甲", "乙"]) => ({
    id,
    reasoning: "because",
    verdict,
    relation,
    note_for_a: notes[0],
    note_for_b: notes[1],
  })

  it("reads verdicts, calls a keep under another relation a relabel, and completes a ranking", () => {
    const ranks = [{ side: "x", key: "a", relation: "near", candidates: ["b", "c", "d"] }]
    const { verdicts, orders } = checkReview(
      {
        pairs: [entry("p1", "keep", "related"), entry("p2", "drop", "near", ["", ""])],
        rankings: [{ id: "r1", order: ["d", "zzz", "d"].filter(k => k !== "zzz") }],
      },
      items,
      ranks,
      ["a", "b", "c", "d"],
    )
    assert.equal(verdicts.get(pairId("a", "b")).verdict, "relabel")
    assert.equal(verdicts.get(pairId("a", "c")).verdict, "drop")
    assert.deepEqual(orders.get("x"), ["d", "b", "c"])
  })

  it("refuses a skipped pair and a kept pair without both notes", () => {
    assert.throws(
      () => checkReview({ pairs: [entry("p1", "keep", "near")], rankings: [] }, items, [], ["a", "b", "c"]),
      /skips pair a \/ c/,
    )
    assert.throws(
      () =>
        checkReview(
          { pairs: [entry("p1", "keep", "near", ["甲", " "]), entry("p2", "drop", "near")], rankings: [] },
          items,
          [],
          ["a", "b", "c"],
        ),
      /without both notes/,
    )
  })
})

const pair = (a, b, relation = "near", old = false) => ({ a, b, relation, noteForA: "甲", noteForB: "乙", old })

describe("assignRanks", () => {
  it("puts a pair both sides proposed first, then each side's own rank", () => {
    const proposals = [
      proposal("a", "c", "near", 1),
      proposal("a", "b", "near", 2),
      proposal("b", "a", "near", 1),
      proposal("d", "a", "near", 1),
    ]
    const { rows } = assignRanks([pair("a", "b"), pair("a", "c"), pair("a", "d")], { proposals })
    const rankOfA = Object.fromEntries(rows.map(row => [row.b, row.rankForA]))
    assert.deepEqual(rankOfA, { b: 1, c: 2, d: 3 })
  })

  it("keeps a pair one side ranks in its top four, and cuts a new pair both sides rank lower", () => {
    const hub = (key, others) => others.map(other => pair(key, other))
    const pairs = [
      ...hub("a", ["b", "c", "d", "e"]),
      ...hub("x", ["0a", "0b", "0c", "0d"]).map(p => ({ ...p, a: p.b, b: p.a })),
      pair("a", "x"),
    ]
    const lopsided = pair("a", "y")
    const { rows, cut } = assignRanks([...pairs, lopsided])
    assert.deepEqual(
      cut.map(p => [p.a, p.b]),
      [["a", "x"]],
    )
    const y = rows.find(row => row.b === "y")
    assert.deepEqual([y.rankForA, y.rankForB], [5, 1])
    assert.ok(rows.every(row => row.rankForA <= PER_RELATION || row.rankForB <= PER_RELATION))
  })

  it("never cuts a relation saved earlier", () => {
    const pairs = ["b", "c", "d", "e", "f"].map(other => pair("a", other, "near", true))
    const spill = ["b", "c", "d", "e", "f"].flatMap(key =>
      ["p", "q", "r", "s"].map(other => pair(key, `${key}${other}`)),
    )
    const { cut } = assignRanks([...pairs, ...spill])
    assert.equal(cut.filter(p => p.old).length, 0)
  })

  it("re-ranks an existing side the model ordered, and reports only the rows whose rank moved", () => {
    const existing = ["b", "c", "d", "e"].map((other, at) => ({
      a: "a",
      b: other,
      relation: "near",
      rankForA: at + 1,
      rankForB: 1,
    }))
    const orders = new Map([[sideId("a", "near"), ["x", "b", "c", "d", "e"]]])
    const { rows, updates } = assignRanks([pair("a", "x")], { existing, orders })
    assert.equal(rows[0].rankForA, 1)
    assert.deepEqual(
      updates.map(u => [u.b, u.rankForA, u.rankForB]),
      [
        ["b", 2, 1],
        ["c", 3, 1],
        ["d", 4, 1],
        ["e", 5, 1],
      ],
    )
  })

  it("asks for a ranking only where a side holds more than four", () => {
    const requests = rankRequests(["b", "c", "d", "e", "f"].map(other => pair("a", other)))
    assert.deepEqual(
      requests.map(r => [r.key, r.candidates.length]),
      [["a", 5]],
    )
  })
})

const fakeAsk = ({
  neighbours = {},
  verdict = () => "keep",
  relabel = () => null,
  fail = () => false,
}: FakeAskOptions = {}) => {
  const calls: { label: string; message: string }[] = []
  const ask = async ({ label, message, schema }) => {
    calls.push({ label, message })
    if (fail(label)) throw new Error("boom")
    if (label.startsWith("generate")) {
      const anchors = message.split("<anchors>\n")[1].split("\n</anchors>")[0].split("\n")
      return { anchors: anchors.map(key => ({ key, ...empty(), ...(neighbours[key] ?? {}) })) }
    }
    const pairs = (message.split("<pairs>\n")[1]?.split("</pairs>")[0] ?? "").split("\n").filter(Boolean)
    const ranks = (message.split("<rank>\n")[1]?.split("</rank>")[0] ?? "").split("\n").filter(Boolean)
    assert.ok(schema.properties.pairs)
    return {
      pairs: pairs.map(line => {
        const [id, a, b, proposed] = line.split(" | ")
        const v = verdict(a, b)
        return {
          id,
          reasoning: `${a}-${b}`,
          verdict: v,
          relation: relabel(a, b) ?? proposed.split(" ")[0],
          note_for_a: v === "drop" ? "" : `${b}异于${a}`,
          note_for_b: v === "drop" ? "" : `${a}异于${b}`,
        }
      }),
      rankings: ranks.map(line => {
        const [id, , , candidates] = line.split(" | ")
        return { id, order: candidates.split("; ").reverse() }
      }),
    }
  }
  return { ask, calls }
}

describe("relinkAll", () => {
  const lemmas = ["a", "b", "c", "d", "e"].map(key => lemma(key))

  it("generates, reviews, drops only what review rejects, and fills notes on old links", async () => {
    const { ask, calls } = fakeAsk({
      neighbours: { a: { near: [item("b")], contrast: [item("c")] }, b: { near: [item("a")] } },
      verdict: (a, b) => (a === "a" && b === "c" ? "drop" : b === "e" ? "drop" : "keep"),
    })
    const result = await relinkAll({
      lemmas,
      oldLinks: [
        { a: "a", b: "c", relation: "confusable" },
        { a: "b", b: "d", relation: "near" },
        { a: "d", b: "e", relation: "near" },
        { a: "a", b: "gone", relation: "near" },
      ],
      ask,
    })
    assert.deepEqual(
      calls.map(c => c.label),
      ["generate 1/1", "review 1/1"],
    )
    assert.deepEqual(
      result.rows.map(r => [r.a, r.b, r.relation, r.noteForA, r.rankForA]),
      [
        ["a", "b", "near", "b异于a", 1],
        ["b", "d", "near", "d异于b", 2],
      ],
    )
    const diff = diffLinks(result.liveOld, result.verdicts, result.rows)
    assert.deepEqual(
      diff.dropped.map(l => [l.a, l.b]),
      [
        ["a", "c"],
        ["d", "e"],
      ],
    )
    assert.deepEqual(
      diff.kept.map(r => [r.a, r.b]),
      [["b", "d"]],
    )
    assert.deepEqual(
      result.staleOld.map(l => l.b),
      ["gone"],
    )
    const report = relinkReport({
      lemmas,
      diff,
      rows: result.rows,
      cut: result.cut,
      staleOld: result.staleOld,
      total: 9,
      command: "node relink",
      generatedAt: "2026-11-24 00:00",
      model: "opus",
    })
    assert.match(report, /writes 9 rows/)
    assert.match(report, /Old relations to delete\n\n- \*\*a\*\* ↔ \*\*c\*\* \(was confusable\): a-c/)
  })

  it("batches anchors and fails after three attempts on a batch", async () => {
    const many = Array.from({ length: ANCHORS_PER_CALL + 1 }, (_, at) => lemma(`k${String(at).padStart(2, "0")}`))
    const { ask, calls } = fakeAsk({ fail: label => label === "generate 2/2" })
    await assert.rejects(relinkAll({ lemmas: many, oldLinks: [], ask }), LinkingFailed)
    assert.equal(calls.filter(c => c.label === "generate 2/2").length, 3)
  })
})

describe("nightly", () => {
  const lemmas = [lemma("a", "1"), lemma("b", "2"), lemma("c", "3"), lemma("x", "4"), lemma("y", "5")]

  it("takes the oldest unchecked expressions, at most the cap", () => {
    assert.deepEqual(uncheckedLemmas(lemmas, ["a", "c"], 2), ["b", "x"])
  })

  it("links the new expressions to the whole collection, re-ranks a full side, and marks every anchor", async () => {
    const existing = ["b", "c", "y", "z"].map((other, at) => ({
      a: "a",
      b: other,
      relation: "near",
      rankForA: at + 1,
      rankForB: 1,
    }))
    const all = [...lemmas, lemma("z")]
    const { ask, calls } = fakeAsk({ neighbours: { x: { near: [item("a")] } } })
    const outcome = await linkNew({ lemmas: all, anchors: ["x"], existing, ask })
    assert.equal(calls.length, 2)
    assert.match(calls[1].message, /r1 \| a \| near \| b; c; y; z; x/)
    assert.deepEqual(outcome.marks, ["x"])
    assert.deepEqual(
      outcome.rows.map(r => [r.a, r.b, r.rankForA, r.rankForB]),
      [["a", "x", 1, 1]],
    )
    assert.deepEqual(
      outcome.updates.map(u => [u.b, u.rankForA]),
      [
        ["b", 5],
        ["c", 4],
        ["z", 2],
      ],
    )

    const writes = nightlyWrites("u1", outcome)
    assert.deepEqual(
      writes.map(w => w.text),
      [UPSERT_LINKS, UPDATE_RANKS, MARK_CHECKED],
    )
    assert.deepEqual(writes[0].params.slice(0, 4), ["u1", ["a"], ["x"], ["near"]])
    assert.deepEqual(writes[2].params, ["u1", ["x"]])
  })

  it("asks once more for a ranking when review moves a pair onto a full side", async () => {
    const near = ["b", "c", "y", "z"].map((other, at) => ({
      a: "a",
      b: other,
      relation: "near",
      rankForA: at + 1,
      rankForB: 1,
    }))
    const related = ["e", "f", "g", "h"].map((other, at) => ({
      a: "a",
      b: other,
      relation: "related",
      rankForA: at + 1,
      rankForB: 1,
    }))
    const all = [...lemmas, ...["e", "f", "g", "h", "z"].map(key => lemma(key))]
    const relabelled = fakeAsk({
      neighbours: { x: { near: [item("a")] } },
      verdict: () => "relabel",
      relabel: () => "related",
    })
    const outcome = await linkNew({ lemmas: all, anchors: ["x"], existing: [...near, ...related], ask: relabelled.ask })
    assert.deepEqual(
      relabelled.calls.map(c => c.label),
      ["generate 1/1", "review 1/1", "review 1/1"],
    )
    assert.match(
      relabelled.calls[2].message,
      /<pairs>\n<\/pairs>\n<rank>\nr1 \| a \| related \| e; f; g; h; x\n<\/rank>/,
    )
    assert.deepEqual(
      outcome.rows.map(r => [r.relation, r.rankForA]),
      [["related", 1]],
    )

    const kept = fakeAsk({ neighbours: { x: { near: [item("a")] } } })
    await linkNew({ lemmas: all, anchors: ["x"], existing: [...near, ...related], ask: kept.ask })
    assert.equal(kept.calls.length, 2)
  })

  it("marks an expression with no neighbours", async () => {
    const outcome = await linkNew({ lemmas, anchors: ["y"], existing: [], ask: fakeAsk().ask })
    assert.deepEqual(nightlyWrites("u1", outcome), [{ text: MARK_CHECKED, params: ["u1", ["y"]] }])
  })

  it("leaves nothing to write when a call keeps failing", async () => {
    const { ask } = fakeAsk({ neighbours: { x: { near: [item("a")] } }, fail: label => label.startsWith("review") })
    await assert.rejects(linkNew({ lemmas, anchors: ["x"], existing: [], ask }), LinkingFailed)
  })
})

describe("linkNight", () => {
  const anchors = Array.from({ length: NIGHTLY_BATCH + 5 }, (_, at) => `n${String(at).padStart(2, "0")}`)
  const lemmas = [lemma("hub"), ...anchors.map(key => lemma(key))]
  const neighbours = Object.fromEntries(anchors.map(key => [key, { near: [item("hub")] }]))

  it("commits each batch before the next, and the next sees the earlier links", async () => {
    const { ask } = fakeAsk({ neighbours })
    const reads: number[] = []
    const writes: Outcome[] = []
    const night = await linkNight({
      lemmas,
      anchors,
      readExisting: async () => {
        reads.push(writes.length)
        return []
      },
      write: async outcome => writes.push(outcome),
      ask,
      now: () => 0,
      deadline: 1,
    })
    assert.deepEqual(reads, [0, 1])
    assert.equal(night.failed, false)
    assert.deepEqual(
      writes.map(w => w.marks.length),
      [NIGHTLY_BATCH, 5],
    )
    assert.ok(writes[1].updates.some(u => u.b === "hub" || u.a === "hub"))
  })

  it("starts no batch once the budget is spent, and that is not a failure", async () => {
    let clock = 0
    const { ask } = fakeAsk({ neighbours })
    const writes: Outcome[] = []
    const night = await linkNight({
      lemmas,
      anchors,
      readExisting: async () => [],
      write: async outcome => {
        writes.push(outcome)
        clock = 100
      },
      ask,
      now: () => clock,
      deadline: 50,
    })
    assert.equal(writes.length, 1)
    assert.equal(night.left, 5)
    assert.equal(night.failed, false)
  })

  it("keeps an earlier batch's writes when a later batch fails, and reports the run failed", async () => {
    let generated = 0
    const inner = fakeAsk({ neighbours }).ask
    const ask = async request => {
      if (request.label.startsWith("generate") && generated++ >= 1) throw new Error("boom")
      return inner(request)
    }
    const writes: Outcome[] = []
    const night = await linkNight({
      lemmas,
      anchors,
      readExisting: async () => [],
      write: async outcome => writes.push(outcome),
      ask,
      now: () => 0,
      deadline: 1,
    })
    assert.equal(writes.length, 1)
    assert.equal(night.done.length, 1)
    assert.equal(night.failed, true)
    assert.deepEqual(night.failures[0].anchors, anchors.slice(NIGHTLY_BATCH))
  })

  it("lays a batch's rows and rank changes over the stored links", () => {
    const stored = [{ a: "a", b: "b", relation: "near", rankForA: 1, rankForB: 1 }]
    const merged = overlayLinks(stored, [
      {
        rows: [{ a: "a", b: "c", relation: "near", rankForA: 1, rankForB: 1 }],
        updates: [{ a: "a", b: "b", rankForA: 2, rankForB: 1 }],
      },
    ])
    assert.deepEqual(
      merged.map(row => [row.b, row.rankForA]),
      [
        ["b", 2],
        ["c", 1],
      ],
    )
    assert.equal(stored[0].rankForA, 1)
  })
})

describe("ask", () => {
  it("hands every call a check, so a cache keeps only answers that pass it", async () => {
    const cache = new Map()
    let reviews = 0
    const inner = fakeAsk({ neighbours: { x: { near: [item("a")] } } }).ask
    const ask = async request => {
      assert.equal(typeof request.check, "function")
      if (cache.has(request.message)) return cache.get(request.message)
      let value = await inner(request)
      if (request.label.startsWith("review") && reviews++ === 0) value = { ...value, pairs: [] }
      request.check(value)
      cache.set(request.message, value)
      return value
    }
    const lemmas = ["a", "x"].map(key => lemma(key))
    const outcome = await linkNew({ lemmas, anchors: ["x"], existing: [], ask })
    assert.equal(reviews, 2)
    assert.equal(outcome.rows.length, 1)
    for (const value of cache.values()) assert.ok(!Array.isArray(value.pairs) || value.pairs.length > 0)
  })
})

describe("runJobs", () => {
  it("retries a failing job and returns results in order", async () => {
    let tries = 0
    const results = await runJobs(
      [
        { label: "one", run: async () => 1 },
        {
          label: "two",
          run: async () => {
            tries += 1
            if (tries < 3) throw new Error("again")
            return 2
          },
        },
      ],
      { concurrency: 2 },
    )
    assert.deepEqual(results, [1, 2])
    assert.equal(tries, 3)
  })
})
