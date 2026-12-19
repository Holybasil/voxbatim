import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildLibraryIndex } from "./review-library.ts"
import {
  AHEAD_SIZE,
  NEW_PER_DAY,
  ROUND_LIMIT,
  checkContexts,
  contextItems,
  generatedAttemptId,
  planBody,
  planDay,
  resolveSentences,
  reuseSentences,
} from "./review-plan.ts"

const NOW = new Date("2026-11-14T01:00:00.000Z")
const DAY_START = new Date("2026-11-13T16:00:00.000Z")
const DAY_END = new Date("2026-11-14T16:00:00.000Z")
const minutesFromNow = minutes => new Date(NOW.getTime() + minutes * 60_000)

let ids = 0
const unit = (lemmaKey, patch = {}) => {
  ids++
  return {
    id: `u${ids}`,
    slug: "mine",
    sentenceText: `They ${lemmaKey} it, line ${ids}.`,
    selectedText: lemmaKey,
    sentenceZh: null,
    lemmaKey,
    lemmaDisplay: lemmaKey,
    senseZh: "意思",
    searchPatterns: [lemmaKey],
    senseNo: 1,
    contentUpdatedAt: "2026-09-01T00:00:00.000Z",
    createdAt: new Date(Date.UTC(2026, 9, 1) + ids * 60_000).toISOString(),
    ...patch,
  }
}

const row = (lemmaKey, patch = {}) => ({
  lemmaKey,
  senseNo: 1,
  due: minutesFromNow(-60),
  state: 2,
  lapses: 0,
  suspended: false,
  rowVersion: 3,
  ...patch,
})

const twice = lemmaKey =>
  [1, 2].map(day => ({
    lemmaKey,
    senseNo: 1,
    source: "own",
    slug: "mine",
    sentenceText: "",
    unitId: null,
    kind: "translate",
    appliedAt: `2026-11-0${day}T00:00:00.000Z`,
  }))

const plan = (patch: Record<string, unknown> & { library?: object } = {}) =>
  planDay({
    sessionId: "2026-11-14",
    userId: "u1",
    dayStart: DAY_START,
    dayEnd: DAY_END,
    cards: [],
    units: [],
    applied: [],
    appliedToday: 0,
    newToday: 0,
    ...patch,
    library: {
      index: buildLibraryIndex([]),
      translationOf: () => null,
      episodeName: slug => `Episode ${slug}`,
      sentenceExists: () => true,
      ...patch.library,
    },
  })

const keys = result => result.items.map(item => item.card.lemmaKey)

describe("planDay", () => {
  it("takes every card due before the day ends, most overdue first, then new cards oldest saved first", () => {
    const result = plan({
      units: [unit("new-a"), unit("due-late"), unit("learning"), unit("due-early"), unit("new-b")],
      cards: [
        row("due-late", { due: minutesFromNow(600) }),
        row("due-early", { due: minutesFromNow(-3 * 24 * 60) }),
        row("learning", { state: 1, due: minutesFromNow(120) }),
      ],
    })
    assert.deepEqual(keys(result), ["due-early", "learning", "due-late", "new-a", "new-b"])
    assert.equal(result.items[1].dueAt, minutesFromNow(120).toISOString())
    assert.deepEqual(
      {
        isNew: result.items[3].card.isNew,
        rowVersion: result.items[3].card.rowVersion,
        state: result.items[3].card.state,
      },
      { isNew: true, rowVersion: 0, state: null },
    )
  })

  it("leaves a card due tomorrow for tomorrow", () => {
    const result = plan({
      units: [unit("today"), unit("tomorrow")],
      cards: [row("today", { due: minutesFromNow(60) }), row("tomorrow", { due: DAY_END })],
    })
    assert.deepEqual(keys(result), ["today"])
  })

  it("takes a saved line's translation from the episode when the save carried none", () => {
    const result = plan({
      units: [unit("bare"), unit("kept", { sentenceZh: "存下的翻译" })],
      library: { translationOf: (slug, text) => `${slug}: ${text}` },
    })
    assert.deepEqual(
      result.items.map(item => item.sentence?.zh),
      [`mine: ${result.items[0].sentence?.text}`, "存下的翻译"],
    )
  })

  it("skips suspended cards and cards whose expressions were all removed", () => {
    const result = plan({ units: [unit("kept")], cards: [row("kept", { suspended: true }), row("orphan")] })
    assert.deepEqual(result.items, [])
  })

  it("introduces at most ten new cards a day, counting those already introduced", () => {
    const units = Array.from({ length: NEW_PER_DAY + 3 }, (_, i) => unit(`fresh-${i}`))
    assert.equal(plan({ units }).items.length, NEW_PER_DAY)
    assert.equal(plan({ units, newToday: NEW_PER_DAY - 1 }).items.length, 1)
  })

  it("introduces nothing new while more than thirty review cards are due", () => {
    const due = Array.from({ length: 31 }, (_, i) => `due-${i}`)
    const result = plan({ units: [...due.map(key => unit(key)), unit("fresh")], cards: due.map(key => row(key)) })
    assert.equal(
      result.items.some(item => item.card.isNew),
      false,
    )
  })

  it("stops at twenty-five cards and says how many carry over to tomorrow", () => {
    const due = Array.from({ length: ROUND_LIMIT + 2 }, (_, i) => `due-${i}`)
    const result = plan({
      units: due.map(key => unit(key)),
      cards: due.map((key, i) => row(key, { due: minutesFromNow(-i) })),
    })
    assert.equal(result.items.length, ROUND_LIMIT)
    assert.equal(result.carriedOver, 2)
    assert.equal(result.items[0].card.lemmaKey, `due-${ROUND_LIMIT + 1}`)
  })

  it("brings five cards forward when nothing is due and nothing was answered today", () => {
    const ahead = Array.from({ length: 7 }, (_, i) => `ahead-${i}`)
    const result = plan({
      units: ahead.map(key => unit(key)),
      cards: ahead.map((key, i) => row(key, { due: minutesFromNow((i + 2) * 24 * 60) })),
    })
    assert.deepEqual(keys(result), ahead.slice(0, AHEAD_SIZE))
    assert.equal(result.ahead, true)
    assert.equal(result.carriedOver, 0)
  })

  it("does not bring cards forward once something was answered today", () => {
    const result = plan({
      units: [unit("ahead")],
      cards: [row("ahead", { due: minutesFromNow(3 * 24 * 60) })],
      appliedToday: 3,
    })
    assert.deepEqual({ items: result.items, ahead: result.ahead }, { items: [], ahead: false })
  })

  it("reports a card whose saved sentences are no longer in the captions, without spending a slot on it", () => {
    const result = plan({
      units: [unit("gone"), unit("fine")],
      cards: [row("gone"), row("fine")],
      library: { sentenceExists: (_, text) => !text.startsWith("They gone") },
      appliedToday: ROUND_LIMIT - 1,
    })
    assert.deepEqual(
      result.items.map(item => [item.card.lemmaKey, item.missing]),
      [
        ["gone", true],
        ["fine", false],
      ],
    )
  })

  it("asks for a mentor sentence with today's id once a mature card has no library line", () => {
    const result = plan({ units: [unit("mature")], cards: [row("mature")], applied: twice("mature") })
    assert.deepEqual(
      { sentence: result.items[0].sentence, kind: result.items[0].kind, generatedId: result.items[0].generatedId },
      { sentence: null, kind: "translate", generatedId: generatedAttemptId("2026-11-14", "u1", "mature", 1) },
    )
    assert.equal(result.items[0].generatedId, "generated:2026-11-14:u1:mature:1")
  })

  it("never asks two questions on one sentence: a later card takes another saved sentence or gives its place away", () => {
    const shared = "We priced in the risk and moved on."
    const result = plan({
      units: [
        unit("price in", { sentenceText: shared }),
        unit("move on", { sentenceText: shared }),
        unit("risk", { sentenceText: shared }),
        unit("risk", { sentenceText: "The risk was real." }),
        unit("later"),
      ],
      newToday: NEW_PER_DAY - 3,
    })
    assert.deepEqual(keys(result), ["price in", "risk", "later"])
    assert.equal(result.items[1].sentence?.text, "The risk was real.")
  })

  it("passes over a library line an earlier card is already asking about", () => {
    const result = plan({
      units: [
        unit("a cut", { slug: "other", sentenceText: "The market priced in a cut." }),
        unit("priced in", { sentenceText: "We priced in the risk." }),
      ],
      cards: [row("a cut", { due: minutesFromNow(-600) }), row("priced in")],
      applied: twice("priced in"),
      library: {
        index: buildLibraryIndex([
          {
            slug: "other",
            name: "Other",
            lines: ["The market priced in a cut.", "Rates were priced in very early on."],
          },
        ]),
      },
    })
    assert.deepEqual(
      result.items.map(item => item.sentence?.text),
      ["The market priced in a cut.", "Rates were priced in very early on."],
    )
  })

  it("keeps the saved sentence a mentor question falls back on clear of every other question", () => {
    const result = plan({
      units: [
        unit("mature", { sentenceText: "Shared line." }),
        unit("mature", { sentenceText: "Own line." }),
        unit("first", { sentenceText: "Shared line." }),
      ],
      cards: [row("first", { due: minutesFromNow(-600) }), row("mature")],
      applied: twice("mature"),
    })
    assert.deepEqual(
      result.items.map(item => [item.card.lemmaKey, item.sentence?.text ?? null, item.own?.text]),
      [
        ["first", "Shared line.", "Shared line."],
        ["mature", null, "Own line."],
      ],
    )
  })

  it("leaves out expressions with no lemma or no selected span", () => {
    assert.deepEqual(plan({ units: [unit("x", { lemmaKey: null }), unit("y", { selectedText: null })] }).items, [])
  })
})

describe("mentor sentences", () => {
  const mature = () =>
    plan({ units: [unit("mature", { sentenceText: "Own line." })], cards: [row("mature")], applied: twice("mature") })
  const stored = patch => ({
    id: "generated:2026-11-12:mature:1",
    lemmaKey: "mature",
    senseNo: 1,
    text: "We finally got around to it.",
    span: "got around to",
    zh: "我们终于抽空做了。",
    createdAt: "2026-11-12T03:00:00.000Z",
    ...patch,
  })

  it("keeps a sentence written earlier and never answered, copied under today's id and day", () => {
    const { items } = mature()
    const { sentences, copies } = reuseSentences(
      items,
      [
        stored({}),
        stored({ id: "generated:2026-11-10:mature:1", text: "Old one.", createdAt: "2026-11-10T03:00:00.000Z" }),
      ],
      "2026-11-14",
    )
    assert.deepEqual(copies, [
      {
        id: "generated:2026-11-14:u1:mature:1",
        sessionId: "2026-11-14",
        lemmaKey: "mature",
        senseNo: 1,
        text: "We finally got around to it.",
        span: "got around to",
        zh: "我们终于抽空做了。",
      },
    ])
    const resolved = resolveSentences(items, sentences).items[0]
    assert.equal(resolved.generatedId, "generated:2026-11-14:u1:mature:1")
    assert.deepEqual(resolved.sentence, {
      source: "generated",
      slug: null,
      episodeName: null,
      text: "We finally got around to it.",
      span: "got around to",
      zh: "我们终于抽空做了。",
      unitId: null,
    })
  })

  it("uses today's own row as it is, without copying it", () => {
    const { copies, sentences } = reuseSentences(
      mature().items,
      [stored({ id: "generated:2026-11-14:u1:mature:1" }), stored({})],
      "2026-11-14",
    )
    assert.deepEqual(copies, [])
    assert.equal(sentences.size, 1)
  })

  it("asks the mentor for the rest, avoiding the sentences already saved", () => {
    const units = [unit("mature", { sentenceText: "Own line.", lemmaDisplay: "get around to sth", senseZh: "抽空做" })]
    const { items } = plan({ units, cards: [row("mature")], applied: twice("mature") })
    assert.deepEqual(contextItems(items, units), [
      {
        key: "generated:2026-11-14:u1:mature:1",
        expression: "get around to sth",
        sense_zh: "抽空做",
        avoid: ["Own line."],
      },
    ])
  })

  it("keeps only sentences whose span is in them and whose length is four to forty words", () => {
    const keys = ["a", "b", "c", "d"]
    const written = checkContexts(keys, {
      items: [
        {
          key: "a",
          sentence_en: " We finally got around to it. ",
          span: "got around to",
          translation_zh: "我们终于做了。",
        },
        { key: "b", sentence_en: "We got to it.", span: "got around to", translation_zh: "" },
        { key: "c", sentence_en: "Got around to.", span: "got around to", translation_zh: "" },
        { key: "zzz", sentence_en: "We finally got around to it.", span: "got around to", translation_zh: "" },
      ],
    })
    assert.deepEqual([...written.keys()], ["a"])
    assert.deepEqual(written.get("a"), {
      text: "We finally got around to it.",
      span: "got around to",
      zh: "我们终于做了。",
    })
  })

  it("falls back to the saved sentence when the mentor's failed, and carries the card over when there is none", () => {
    const { items } = plan({
      units: [unit("mature", { sentenceText: "Own line." }), unit("first", { sentenceText: "Own line." })],
      cards: [row("first", { due: minutesFromNow(-600) }), row("mature")],
      applied: twice("mature"),
    })
    const lonely = resolveSentences(items, new Map())
    assert.deepEqual(keys(lonely), ["first"])
    assert.equal(lonely.carriedOver, 1)

    const fallback = resolveSentences(mature().items, new Map()).items[0]
    assert.deepEqual(
      {
        kind: fallback.kind,
        text: fallback.sentence.text,
        source: fallback.sentence.source,
        generatedId: fallback.generatedId,
      },
      { kind: "translate", text: "Own line.", source: "own", generatedId: null },
    )
  })
})

describe("planBody", () => {
  it("leaves out each item's key, whose NUL a jsonb column refuses", () => {
    const { items } = plan({ units: [unit("fresh")] })
    assert.equal(items[0].key.includes("\u0000"), true)
    const body = planBody({
      sessionId: "2026-11-14",
      dayStart: DAY_START,
      dayEnd: DAY_END,
      plannedAt: NOW,
      ahead: false,
      carriedOver: 0,
      items,
    })
    assert.equal(JSON.stringify(body).includes("\\u0000"), false)
    assert.equal(body.items[0].card.lemmaKey, "fresh")
    assert.equal("key" in body.items[0], false)
  })

  it("records the day it was planned for and caps only a normal day", () => {
    const body = planBody({
      sessionId: "2026-11-14",
      dayStart: DAY_START,
      dayEnd: DAY_END,
      plannedAt: NOW,
      ahead: false,
      carriedOver: 2,
      items: [],
    })
    assert.deepEqual(body, {
      version: 1,
      sessionId: "2026-11-14",
      dayStart: DAY_START.toISOString(),
      dayEnd: DAY_END.toISOString(),
      plannedAt: NOW.toISOString(),
      limit: ROUND_LIMIT,
      carriedOver: 2,
      items: [],
    })
    assert.equal(planBody({ ...body, dayStart: DAY_START, dayEnd: DAY_END, plannedAt: NOW, ahead: true }).limit, null)
  })
})
