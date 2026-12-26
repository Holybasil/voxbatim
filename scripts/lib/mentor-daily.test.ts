import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  ASKED_MAX,
  DAY_SCHEMA,
  DAY_SYSTEM,
  LESSON_SYSTEM,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  WEAKNESS_NAMES,
  analysisFact,
  changedFromEvidence,
  changedThisWeek,
  checkDay,
  checkProfile,
  checkSummary,
  dayMessage,
  dayPicks,
  lessonMessage,
  lessonSchema,
  lineKeys,
  mergeEvidence,
  mustTag,
  parseSenseKey,
  profileMessage,
  profileSchema,
  questionFact,
  recentQuestions,
  senseKey,
  shadowFact,
  shadowOverview,
  summaryMessage,
} from "./mentor-daily.ts"

type SummaryCheck = Parameters<typeof checkSummary>[1]
type ShadowCheck = NonNullable<SummaryCheck["shadow"]>

const noShadow = { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }
const candidate = {
  word: "candidate",
  takes: 20,
  dark: 19,
  kind: "dropped",
  sound: "dɪ",
  say: "kæn·dɪ·deɪt",
  said: "kæn·deɪt",
  fixed: 0,
  still: 3,
}
const manager = {
  word: "manager",
  takes: 6,
  dark: 4,
  kind: "sound",
  sound: "n",
  say: "mæn·ə·dʒɚ",
  said: null,
  fixed: 2,
  still: 0,
}
const the = { word: "the", takes: 40, dark: 3, kind: "unheard", sound: null, say: null, said: null, fixed: 0, still: 0 }
const shadowed = { lines: 12, takes: 50, lineDays: 12, clean: 5, words: [candidate, manager, the] }

describe("lessonSchema", () => {
  it("lets a question name only a listed sentence id, each once", () => {
    const question = lessonSchema(["Q1", "Q2", "Q1"]).properties.items.items.properties.questions.items
    assert.deepEqual(question.properties.sentence, { type: "string", enum: ["Q1", "Q2"] })
    assert.ok(question.required.includes("sentence"))
  })

  it("tells the model to give the id, not the sentence's text", () => {
    assert.match(
      LESSON_SYSTEM,
      /`sentence` is that id as written in the brackets \(for example Q1\), never the sentence's text/,
    )
  })
})

describe("senseKey / parseSenseKey", () => {
  it("round-trips, including a lemma with a # in it", () => {
    assert.deepEqual(parseSenseKey(senseKey("c#", 2)), { lemmaKey: "c#", senseNo: 2 })
    assert.equal(parseSenseKey("nothing"), null)
  })
})

describe("mergeEvidence", () => {
  it("keeps what the entry had and adds new ids once", () => {
    assert.deepEqual(
      mergeEvidence(
        [{ id: "r:1", day: "2026-11-12" }],
        [
          { id: "r:1", day: "2026-11-12" },
          { id: "r:2", day: "2026-11-20" },
        ],
      ),
      [
        { id: "r:1", day: "2026-11-12" },
        { id: "r:2", day: "2026-11-20" },
      ],
    )
  })
})

describe("checkProfile", () => {
  const saved = new Set(["pick up#1", "to be fair#0", "kind of#0", "honestly#0", "pull off#0"])
  const facts = new Map([
    ["r:1", { day: "2026-11-12" }],
    ["r:2", { day: "2026-11-20" }],
    ["s:1", { day: "2026-11-20" }],
    ["c:1", { day: "2026-11-21" }],
  ])
  const base = { key: "pick up#1", problem: "misread", note_zh: "当成了学会", spoken: true, confused_with: "" }

  it("keeps saved expressions with a note, a weakness and new evidence", () => {
    const result = checkProfile(
      {
        expressions: [
          { ...base, weakness: "literal", change: "worse", evidence: ["r:1", "x:9"] },
          { ...base, key: "gone#0", weakness: "literal", change: "new", evidence: ["r:2"] },
          { ...base, key: "honestly#0", problem: "none", weakness: "none", change: "better", evidence: [] },
        ],
        sounds: [],
        habits: [],
      },
      { saved, facts },
    )
    assert.deepEqual(result.expressions, [
      {
        key: "pick up#1",
        lemmaKey: "pick up",
        senseNo: 1,
        problem: "misread",
        weakness: "literal",
        confusedWith: null,
        change: "worse",
        noteZh: "当成了学会",
        spoken: true,
        evidence: [{ id: "r:1", day: "2026-11-12" }],
      },
    ])
    assert.equal(result.problems.length, 3)
  })

  it("keeps what an expression was confused with only for a confusion, and no weakness on a mastered one", () => {
    const result = checkProfile(
      {
        expressions: [
          {
            ...base,
            key: "pull off#0",
            weakness: "confusion",
            confused_with: " put off ",
            change: "new",
            evidence: ["r:2"],
          },
          { ...base, weakness: "literal", confused_with: "pick", change: "worse", evidence: ["r:1"] },
          { ...base, key: "kind of#0", problem: "none", weakness: "nuance", change: "better", evidence: ["r:2"] },
          { ...base, key: "to be fair#0", weakness: "none", change: "worse", evidence: ["r:2"] },
        ],
        sounds: [],
        habits: [],
      },
      { saved, facts },
    )
    assert.deepEqual(
      result.expressions.map(entry => [entry.key, entry.weakness, entry.confusedWith]),
      [
        ["pull off#0", "confusion", "put off"],
        ["pick up#1", "literal", null],
        ["kind of#0", null, null],
        ["to be fair#0", null, null],
      ],
    )
    assert.deepEqual(result.problems, ["expression to be fair#0: not mastered and no weakness"])
  })

  it("takes an expression it must tag without new evidence, and logs one it left out", () => {
    const result = checkProfile(
      {
        expressions: [{ ...base, weakness: "context", change: "same", evidence: [] }],
        sounds: [],
        habits: [],
      },
      { saved, facts, mustTag: new Set(["pick up#1", "kind of#0"]) },
    )
    assert.deepEqual(
      result.expressions.map(entry => [entry.key, entry.weakness, entry.change, entry.evidence]),
      [["pick up#1", "context", "same", []]],
    )
    assert.deepEqual(result.problems, ["must tag kind of#0: not returned; next week"])
  })

  it("keeps a sound with its word, sound, note and evidence, and a habit with its note and evidence", () => {
    const result = checkProfile(
      {
        expressions: [],
        sounds: [
          {
            id: "new",
            word: "curious",
            sound: "ri",
            note_zh: "中间的音吞了",
            change: "new",
            evidence: ["s:2026-11-20:a", "s:2026-11-20:b"],
          },
          {
            id: "new",
            word: "prep",
            sound: "e",
            note_zh: "同一句读了两天",
            change: "new",
            evidence: ["s:2026-11-20:a", "s:2026-11-22:a"],
          },
          { id: "snd-1", word: "product", sound: "t", note_zh: "词尾", change: "better", evidence: ["s:1"] },
          { id: "snd-zz", word: "data", sound: "t", note_zh: "编的 id", change: "worse", evidence: ["s:1"] },
          { id: "new", word: "", sound: "t", note_zh: "没有词", change: "new", evidence: ["s:1"] },
        ],
        habits: [
          { id: "new", note_zh: "爱追问用法", change: "new", evidence: ["c:1"] },
          { id: "new", note_zh: "没证据", change: "new", evidence: [] },
        ],
      },
      {
        saved,
        facts: new Map([
          ...facts,
          ["s:2026-11-20:a", { day: "2026-11-20" }],
          ["s:2026-11-20:b", { day: "2026-11-20" }],
          ["s:2026-11-22:a", { day: "2026-11-22" }],
        ]),
        sounds: new Map([["snd-1", {}]]),
      },
    )
    assert.deepEqual(
      result.sounds.map(entry => [entry.id, entry.word, entry.sound, entry.change]),
      [
        [null, "curious", "ri", "new"],
        ["snd-1", "product", "t", "better"],
      ],
    )
    assert.deepEqual(
      result.habits.map(entry => [entry.id, entry.noteZh, entry.evidence]),
      [[null, "爱追问用法", [{ id: "c:1", day: "2026-11-21" }]]],
    )
    assert.equal(result.problems.length, 4)
    assert.ok(result.problems.includes("sound prep: unclear in one line only"))
  })

  it("takes an entry marked new under an id of its own making as a new entry", () => {
    const result = checkProfile(
      {
        expressions: [],
        sounds: [
          {
            id: "new-that-a",
            word: "that",
            sound: "a",
            note_zh: "元音没读到位",
            change: "new",
            evidence: ["s:2026-11-20:a", "s:2026-11-22:b"],
          },
        ],
        habits: [{ id: "new-check-cards", note_zh: "会回头看卡片", change: "new", evidence: ["c:1"] }],
      },
      {
        saved,
        facts: new Map([
          ...facts,
          ["s:2026-11-20:a", { day: "2026-11-20" }],
          ["s:2026-11-22:b", { day: "2026-11-22" }],
        ]),
      },
    )
    assert.deepEqual(
      result.sounds.map(entry => [entry.id, entry.word]),
      [[null, "that"]],
    )
    assert.deepEqual(
      result.habits.map(entry => [entry.id, entry.noteZh]),
      [[null, "会回头看卡片"]],
    )
    assert.deepEqual(result.problems, [])
  })
})

describe("profileSchema", () => {
  const idEnums = schema => [
    schema.properties.sounds.items.properties.id.enum,
    schema.properties.habits.items.properties.id.enum,
  ]

  it("lets a sound or habit id be only one already in the profile, or new", () => {
    const schema = profileSchema({
      soundIds: new Map([
        ["snd-1", {}],
        ["snd-2", {}],
      ]).keys(),
      habitIds: ["hab-1"],
    })
    assert.deepEqual(idEnums(schema), [
      ["snd-1", "snd-2", "new"],
      ["hab-1", "new"],
    ])
  })

  it("allows only new when the profile has none", () => {
    assert.deepEqual(idEnums(profileSchema({ soundIds: [], habitIds: [] })), [["new"], ["new"]])
  })
})

describe("mustTag", () => {
  const saved = new Set(["pick up#1", "kind of#0", "honestly#0", "gone#0"])
  const misses = new Map([
    ["kind of\u00000", ["2026-12-01"]],
    ["honestly\u00000", ["2026-12-02"]],
    ["pick up\u00001", ["2026-12-02"]],
    ["unsaved\u00000", ["2026-12-02"]],
  ])
  const expression = (lemmaKey, senseNo, problem, weakness) => ({
    kind: "expression",
    lemmaKey,
    senseNo,
    problem,
    weakness,
  })

  it("lists unmastered expressions with no weakness, and this week's misses with no entry or a mastered one", () => {
    const profile = [
      expression("pick up", 1, "misread", "literal"),
      expression("gone", 0, "missed", null),
      expression("honestly", 0, null, null),
      { kind: "habit", lemmaKey: null, senseNo: null, problem: null, weakness: null },
    ]
    assert.deepEqual(mustTag({ profile, misses, saved }), ["gone#0", "honestly#0", "kind of#0"])
  })
})

describe("changedThisWeek", () => {
  const facts = new Map([
    ["r:1", { day: "2026-12-01", text: "review A", keys: ["pick up#1"] }],
    ["r:2", { day: "2026-12-02", text: "review B", keys: ["kind of#0"] }],
    ["s:1", { day: "2026-12-02", text: "shadow", keys: [] }],
  ])
  const written = {
    expressions: [
      {
        id: "e1",
        key: "pick up#1",
        problem: "misread",
        weakness: "literal",
        confusedWith: null,
        change: "worse",
        noteZh: "n1",
        evidence: [
          { id: "r:1", day: "2026-12-01" },
          { id: "r:0", day: "2026-11-20" },
        ],
      },
      {
        id: "e3",
        key: "gone#0",
        problem: "missed",
        weakness: "not_remembered",
        confusedWith: null,
        change: "same",
        noteZh: "n3",
        evidence: [],
      },
    ],
    sounds: [
      {
        id: "s1",
        word: "curious",
        sound: "ri",
        change: "new",
        noteZh: "n4",
        evidence: [{ id: "s:1", day: "2026-12-02" }],
      },
    ],
    habits: [],
  }
  const profile = [
    {
      kind: "expression",
      id: "e1",
      lemmaKey: "pick up",
      senseNo: 1,
      problem: "misread",
      weakness: "literal",
      noteZh: "n1",
    },
    {
      kind: "expression",
      id: "e2",
      lemmaKey: "kind of",
      senseNo: 0,
      problem: "not_understood",
      weakness: "nuance",
      confusedWith: null,
      noteZh: "n2",
    },
    {
      kind: "expression",
      id: "e3",
      lemmaKey: "gone",
      senseNo: 0,
      problem: "missed",
      weakness: "not_remembered",
      noteZh: "n3",
    },
    { kind: "expression", id: "e4", lemmaKey: "honestly", senseNo: 0, problem: null, weakness: null, noteZh: "n5" },
  ]

  it("carries what changed with this week's evidence, and adds an unmastered expression the week touched as still", () => {
    assert.deepEqual(changedThisWeek({ written, facts, profile }), [
      {
        kind: "expression",
        id: "e1",
        ref: "pick up#1",
        change: "worse",
        problem: "misread",
        weakness: "literal",
        confusedWith: null,
        noteZh: "n1",
        evidence: [{ id: "r:1", day: "2026-12-01", text: "review A" }],
      },
      {
        kind: "sound",
        id: "s1",
        ref: "curious",
        sound: "ri",
        change: "new",
        noteZh: "n4",
        evidence: [{ id: "s:1", day: "2026-12-02", text: "shadow" }],
      },
      {
        kind: "expression",
        id: "e2",
        ref: "kind of#0",
        change: "still",
        problem: "not_understood",
        weakness: "nuance",
        confusedWith: null,
        noteZh: "n2",
        evidence: [{ id: "r:2", day: "2026-12-02", text: "review B" }],
      },
    ])
  })
})

describe("facts from explanations and shadowing", () => {
  it("marks an explained line as weak evidence, with the expressions saved from it", () => {
    const text = analysisFact({ sentenceText: "We pulled it off.", episode: "Ep", keys: ["pull off#0"] })
    assert.match(text, /explain “We pulled it off\.” in 《Ep》/)
    assert.match(text, /pull off#0/)
    assert.match(text, /weak evidence/)
  })

  it("says which words were unclear in the first and last take of a line on one day", () => {
    const score = accuracies => ({
      accuracy: 60,
      error: "None",
      phonemes: accuracies.map(([phoneme, accuracy]) => ({ phoneme, accuracy })),
    })
    const word = (text, mine, theirs, lit) => ({
      text,
      filler: false,
      learner: score(mine),
      original: score(theirs),
      lit,
    })
    const take = lit => ({
      day: "2026-12-02",
      at: "2026-12-02T10:00:00Z",
      slug: "s",
      sentence: "Get it.",
      score: 80,
      rawWords: null,
      words: [
        word(
          "Get",
          [
            ["g", 90],
            ["eh", 90],
            ["t", lit ? 90 : 10],
          ],
          [
            ["g", 90],
            ["eh", 90],
            ["t", 90],
          ],
          lit,
        ),
        word(
          "it.",
          [
            ["ih", 90],
            ["t", 90],
          ],
          [
            ["ih", 90],
            ["t", 90],
          ],
          true,
        ),
      ],
    })
    const text = shadowFact({ episode: "Ep", sentence: "Get it.", takes: [take(false), take(false), take(true)] })
    assert.match(text, /read aloud after the original “Get it\.” in 《Ep》, 3 takes/)
    assert.match(text, /first take: get — the “t” at the end not sounded/)
    assert.match(text, /last take: every word clear/)
  })
})

describe("messages", () => {
  it("lists fact ids exactly as the model must return them", () => {
    const message = profileMessage({
      today: "2026-11-21",
      goal: null,
      saved: [{ key: "pick up#1", display: "pick up", senseZh: "接人", episodes: 1 }],
      profile: [],
      facts: [{ id: "r:1", day: "2026-11-20", text: "review" }],
    })
    assert.match(message, /- \[r:1\] 2026-11-20 review/)
    assert.match(message, /<goal>\(none\)<\/goal>/)
  })

  it("marks the saved sense on the learner's own line, the weakness, the contrast lines and stems to avoid", () => {
    const message = lessonMessage({
      today: "2026-11-21",
      goal: "work meetings",
      items: [
        {
          id: "I1",
          label: "pick up#1 “pick up”",
          weakness: "confusion",
          confusedWith: "pick out",
          noteZh: "和 pick out 混了",
          trouble: ["misread — 当成了学会"],
          sentences: [
            {
              id: "Q1",
              episode: "Ep",
              text: "I'll pick you up.",
              span: "pick you up",
              senses: [],
              savedSense: { id: "S1", zh: "接人" },
            },
            {
              id: "Q2",
              episode: "Ep2",
              text: "Pick out one.",
              span: "Pick out",
              senses: [],
              savedSense: null,
              contrast: true,
            },
          ],
          avoid: ["Old stem."],
        },
      ],
    })
    assert.match(message, /weakness: Expression confusion — confused with “pick out”/)
    assert.match(message, /profile note: 和 pick out 混了/)
    assert.match(message, /saved sense S1: 接人/)
    assert.match(
      message,
      /\[Q2\] 《Ep2》 “Pick out one\.” — holds “Pick out”, the expression it is confused with: only a contrast question here/,
    )
    assert.match(message, /avoid:\n- “Old stem\.”/)
  })

  it("asks for fill and contrast questions, never a typed fill-in, and near or confused options by weakness", () => {
    const question = lessonSchema(["Q1"]).properties.items.items.properties.questions.items
    assert.deepEqual(question.properties.type.enum, ["meaning", "fill", "contrast"])
    assert.deepEqual(question.properties.distractors.items.properties.source.enum, [
      "misread",
      "sense",
      "literal",
      "near",
      "confused",
    ])
    for (const name of Object.values(WEAKNESS_NAMES)) assert.ok(LESSON_SYSTEM.includes(name), name)
  })
})

describe("questions asked about a line", () => {
  const units = [
    { slug: "ep", sentenceText: "I'll pick you up.", lemmaKey: "pick up", senseNo: 1 },
    { slug: "ep", sentenceText: "I'll pick you up.", lemmaKey: "pick up", senseNo: 1 },
    { slug: "ep", sentenceText: "Other line.", lemmaKey: "other", senseNo: 2 },
    { slug: "ep2", sentenceText: "I'll pick you up.", lemmaKey: "elsewhere", senseNo: 1 },
  ]

  it("names the expressions saved from that same line, once each", () => {
    assert.deepEqual(lineKeys(units, "ep", "I'll pick you up."), ["pick up#1"])
    assert.deepEqual(lineKeys(units, "ep", "Never saved."), [])
  })

  it("turns a question into a profile fact with the line, the episode and its saved keys", () => {
    const fact = questionFact({
      question: "Why “up” here?",
      sentenceText: "I'll pick you up.",
      episode: "Ep",
      keys: ["pick up#1"],
    })
    assert.equal(
      fact,
      "asked the mentor about “I'll pick you up.” in 《Ep》 (saved from this line: pick up#1): “Why “up” here?”",
    )
    const message = profileMessage({
      today: "2026-11-24",
      goal: null,
      saved: [],
      profile: [],
      facts: [{ id: "m:42", day: "2026-11-23", text: fact }],
    })
    assert.match(message, /- \[m:42\] 2026-11-23 asked the mentor about/)
  })

  it("keeps the last questions inside the week, both ends, at most ASKED_MAX", () => {
    const many = Array.from({ length: ASKED_MAX + 5 }, (_, i) => ({ day: "2026-11-20", question: `q${i}` }))
    const kept = recentQuestions(
      [{ day: "2026-11-15", question: "old" }, ...many, { day: "2026-11-23", question: "after" }],
      { start: "2026-11-16", end: "2026-11-22" },
    )
    assert.equal(kept.length, ASKED_MAX)
    assert.equal(kept.at(-1).question, `q${ASKED_MAX + 4}`)
    assert.ok(!kept.some(row => row.question === "old" || row.question === "after"))
  })
})

describe("the weekly summary", () => {
  it("is about last week, Monday to Sunday, and never 14 days", () => {
    assert.match(SUMMARY_SYSTEM, /last week, Monday to Sunday/)
    assert.doesNotMatch(SUMMARY_SYSTEM, /14/)
    const message = summaryMessage({
      today: "2026-11-24",
      week: { start: "2026-11-16", end: "2026-11-22" },
      changed: [],
      saves: [],
      listened: [],
      practise: [],
    })
    assert.match(message, /Last week: Monday 2026-11-16 to Sunday 2026-11-22\./)
    assert.doesNotMatch(message, /14/)
  })
})

describe("the day's record", () => {
  const summary = {
    day: "2026-11-23",
    listened: [
      { slug: "a", seconds: 1500 },
      { slug: "b", seconds: 20 },
    ],
    listenedSeconds: 1520,
    finished: ["a"],
    review: {
      cards: 12,
      fresh: 4,
      reviewed: 8,
      rightFirst: 9,
      learned: 1,
      learnedKeys: ["kind of#0"],
      missedFirst: [
        {
          lemmaKey: "to be fair",
          senseNo: 0,
          display: "to be fair",
          kind: "translate",
          answer: "为了公平",
          referenceZh: "说句公道话",
        },
        { lemmaKey: "gone", senseNo: 0, display: "gone", kind: "listen", answer: null, referenceZh: null },
      ],
    },
    saved: [{ lemmaKey: "pick up", senseNo: 1, display: "pick up", slug: "a", sentenceText: "I'll pick you up." }],
    explained: [{ slug: "a", sentenceText: "I'll pick you up." }],
    asked: [{ slug: "a", sentenceText: "I'll pick you up.", question: "Why up?" }],
    practice: { answered: 4, right: 3, byKey: [{ key: "kind of#0", right: 3, wrong: 1 }] },
    shadowed: {
      lines: 1,
      takes: 3,
      lineDays: 1,
      clean: 0,
      words: [{ ...manager, fixed: 1, still: 0 }, { ...candidate }],
    },
    lastActivityAt: "2026-11-23T14:00:00.000Z",
  }
  const episodeName = new Map([
    ["a", "Ep A"],
    ["b", "Ep B"],
  ])
  const titles = new Map([
    ["pick up#1", "pick up"],
    ["to be fair#0", "to be fair"],
    ["kind of#0", "kind of"],
  ])
  const next = {
    listMissed: null,
    offChoices: [{ kind: "expression", key: "to be fair#0", title: "to be fair" }],
    listNext: { kind: "shadow", word: "curious" },
  }
  const message = dayMessage({
    summary,
    episodeName,
    titles,
    profile: [{ key: "to be fair#0", problem: "misread", noteZh: "当成了公平" }],
    next,
  })

  it("lists what the learner did, never the minutes or counts the page shows", () => {
    assert.match(message, /^The day is 2026-11-23 \(UTC\+8\)\./)
    assert.match(message, /<listened>\n- 《Ep A》, finished that day\n- 《Ep B》\n<\/listened>/)
    assert.doesNotMatch(message, /\d+ min\b|of 12/)
    assert.match(
      message,
      /<missed_in_review>\n- to be fair#0 “to be fair”: wrote “为了公平”; it means “说句公道话”\n<\/missed_in_review>/,
    )
    assert.match(message, /<learned>\n- kind of#0 “kind of”\n<\/learned>/)
    assert.match(message, /<saved>\n- pick up#1 “pick up” from 《Ep A》: “I'll pick you up\.”\n<\/saved>/)
    assert.match(message, /<practice>\n- kind of#0 “kind of”: 3 right, 1 wrong\n<\/practice>/)
    assert.match(message, /- to be fair#0: misread — 当成了公平/)
  })

  it("gives the next step's choices the code already worked out", () => {
    assert.match(message, /<list_missed>\(none\)<\/list_missed>/)
    assert.match(message, /<off_list_choices>\n- to be fair#0 “to be fair”\n<\/off_list_choices>/)
    assert.match(message, /<list_next>\n- curious \(shadowing\)\n<\/list_next>/)
  })

  it("asks for three sections and a next step, never for episodes to listen to", () => {
    assert.deepEqual(DAY_SCHEMA.required, ["lead_zh", "remember", "got_it", "come_back", "next"])
    assert.doesNotMatch(DAY_SYSTEM, /listen to next|<episodes>|goal/)
    assert.doesNotMatch(message, /<episodes>|<goal>/)
    assert.match(DAY_SYSTEM, /never invent/)
    assert.match(DAY_SYSTEM, /Never give a pronunciation score, a percentage or a grade/)
  })

  const picks = dayPicks({ summary, shaky: new Set(), lineKeysOf: () => ["pick up#1"], titles })
  const row = (id, zh, title = "") => ({ id, title, zh })
  const answer = (over?: object) => ({
    lead_zh: "今天你问了 pick up 里的 up，弄清了它是接人。",
    remember: {
      text_zh: "今天弄懂了一个常被读偏的短语。试着说 I'll pick you up.",
      rows: [row("r1", "你问为什么是 up，up 在这里是把人接上车。", "pick you up")],
    },
    got_it: { rows: [row("g1", "今天纠正过来了。")] },
    come_back: {
      rows: [
        row("c1", "你写了“为了公平”，其实是“说句公道话”。"),
        row("c2", "听写时没听出来。"),
        row("c3", "练习里错了一次。"),
      ],
    },
    next: { text_zh: "下次听到 curious 时留意中间的音。", off_list: "", row_zh: "中间的 ri 吞了。" },
    ...over,
  })
  const shadowing = words => ({ ...summary, shadowed: { ...summary.shadowed, words } })
  const ids = section => section.map(item => [item.id, item.title, item.sources.join(" ")])

  it("fills come back first, from misses, then what is still shaky, then saves that needed help", () => {
    assert.deepEqual(ids(picks.comeBack), [
      ["c1", "to be fair", "missed_review"],
      ["c2", "gone", "missed_review"],
      ["c3", "kind of", "wrong_practice"],
    ])
    const quiet = dayPicks({
      summary: { ...summary, review: { ...summary.review, missedFirst: [] }, practice: { byKey: [] } },
      shaky: new Set(["pick up#1"]),
      lineKeysOf: () => ["pick up#1"],
      titles,
    })
    assert.deepEqual(ids(quiet.comeBack), [
      ["c1", "pick up", "shaky"],
      ["c2", "candidate", "still_shadowing"],
    ])
    assert.deepEqual(quiet.remember, [])
    const missedAsked = dayPicks({ summary, shaky: new Set(), lineKeysOf: () => ["to be fair#0"], titles })
    assert.deepEqual(missedAsked.comeBack[0].questions, ["Why up?"])
    assert.ok(!missedAsked.remember.some(item => item.kind === "question"))
    const asking = dayPicks({
      summary: { ...summary, review: { ...summary.review, missedFirst: [] }, practice: { byKey: [] } },
      shaky: new Set(),
      lineKeysOf: () => ["pick up#1"],
      titles,
    })
    assert.match(
      dayMessage({ summary, episodeName, titles, profile: [], next, picks: asking }),
      /- c1 · pick up#1 “pick up” · saved, asked the mentor about its line; asked: “Why up\?”/,
    )
  })

  it("puts each expression in one section, the first one it reaches", () => {
    assert.deepEqual(ids(picks.gotIt), [["g1", "manager", "fixed_shadowing"]])
    assert.deepEqual(
      picks.remember.map(item => [item.id, item.kind, item.question ?? null]),
      [["r1", "question", "Why up?"]],
    )
  })

  it("adds one still unclear shadowing word to come back only when there is room, a fixed one never", () => {
    const words = [
      { ...candidate, word: "your", still: 0, fixed: 0 },
      { ...candidate, word: "then", still: 0, fixed: 1 },
      { ...candidate, word: "b", still: 1, fixed: 0 },
    ]
    const room = dayPicks({
      summary: { ...shadowing(words), review: { ...summary.review, missedFirst: [] }, practice: { byKey: [] } },
      shaky: new Set(),
      lineKeysOf: () => [],
      titles,
    })
    assert.deepEqual(ids(room.comeBack), [["c1", "your", "still_shadowing"]])
    assert.deepEqual(ids(room.gotIt), [
      ["g1", "kind of", "learned"],
      ["g2", "then", "fixed_shadowing"],
    ])
    assert.equal(
      dayPicks({ summary: shadowing(words), shaky: new Set(), lineKeysOf: () => [], titles }).comeBack.length,
      3,
    )
  })

  it("keeps questions above lines explained above saves in worth remembering, at most three", () => {
    const busy = dayPicks({
      summary: {
        ...summary,
        asked: [
          { slug: "a", sentenceText: "One.", question: "Q1?" },
          { slug: "a", sentenceText: "One.", question: "Q2?" },
        ],
        explained: [
          { slug: "a", sentenceText: "One." },
          { slug: "b", sentenceText: "Two." },
          { slug: "b", sentenceText: "Three." },
        ],
      },
      shaky: new Set(),
      lineKeysOf: () => [],
      titles,
    })
    assert.deepEqual(
      busy.remember.map(item => [item.kind, item.question ?? item.line]),
      [
        ["question", "Q1?"],
        ["question", "Q2?"],
        ["line", "Two."],
      ],
    )
  })

  it("matches a shadowed word whatever apostrophe it carries", () => {
    const curly = dayPicks({
      summary: { ...shadowing([{ ...candidate, word: "it’s" }]), review: { ...summary.review, missedFirst: [] } },
      shaky: new Set(),
      lineKeysOf: () => [],
      titles,
    })
    assert.equal(curly.comeBack.at(-1)!.ref, "it's")
  })

  it("hands the mentor the chosen rows by id, and asks it to name what was asked", () => {
    const withPicks = dayMessage({
      summary,
      episodeName,
      titles,
      profile: [],

      next,
      picks,
    })
    assert.match(withPicks, /<come_back_rows>\n- c1 · to be fair#0 “to be fair” · missed in review\n/)
    assert.match(withPicks, /<got_it_rows>\n- g1 · word “manager” · fixed while shadowing\n<\/got_it_rows>/)
    assert.match(
      withPicks,
      /<remember_rows>\n- r1 · a question on “I'll pick you up\.” in 《Ep A》: “Why up\?”\n<\/remember_rows>/,
    )
    assert.match(DAY_SYSTEM, /when <asked> has questions, it says what they asked about/)
  })

  it("keeps each chosen row the mentor wrote, titled and labelled by the code", () => {
    const result = checkDay(answer(), { picks })
    assert.equal(result.failed, false)
    assert.deepEqual(result.sections.remember, {
      text: "今天弄懂了一个常被读偏的短语。试着说 I'll pick you up.",
      rows: [
        {
          ref: "pick you up",
          title: "pick you up",
          label: "Asked the mentor",
          zh: "你问为什么是 up，up 在这里是把人接上车。",
        },
      ],
    })
    assert.equal(result.lead, "今天你问了 pick up 里的 up，弄清了它是接人。")
    assert.deepEqual(
      result.sections.comeBack!.rows.map(kept => [kept.title, kept.label]),
      [
        ["to be fair", "Missed in review"],
        ["gone", "Missed in review"],
        ["kind of", "Missed in practice"],
      ],
    )
    assert.deepEqual(result.next, {
      textZh: "下次听到 curious 时留意中间的音。",
      offList: "",
      rowZh: "中间的 ri 吞了。",
    })
  })

  it("drops a row the code did not choose, one left unwritten, one missing the answer written, and phonetics", () => {
    const result = checkDay(
      answer({
        lead_zh: "今天读了 3 句。",
        remember: { rows: [row("r1", "问的是 up。", "nowhere"), row("r9", "多写的。")], text_zh: "慢读 /kjʊ/。" },
        come_back: {
          text_zh: "有个 /ri/ 还没读清。",
          rows: [row("c1", "又错了。"), row("c3", "中间的 /ri/。")],
        },
        next: { text_zh: "留意 /ri/。", off_list: "", row_zh: "" },
      }),
      { picks },
    )
    assert.deepEqual(
      result.sections.remember!.rows.map(kept => kept.title),
      ["pick up"],
    )
    const long = checkDay(answer({ remember: { rows: [row("r1", "问的是 up。", "Why up up up up up up")] } }), {
      picks,
    })
    assert.equal(long.sections.remember!.rows[0].title, "pick up")
    assert.equal(result.sections.remember!.text, null)
    assert.equal(result.sections.comeBack, null)
    assert.equal(result.lead, null)
    for (const expected of [
      /remember r9: not one of its rows/,
      /come_back c1: dropped \(leaves out what was written/,
      /come_back c2: not written, dropped/,
      /come_back c3: carries phonetic symbols, dropped/,
      /next text_zh: carries phonetic symbols/,
    ])
      assert.ok(
        result.problems.some(problem => expected.test(problem)),
        String(expected),
      )
  })

  it("keeps one row per title in a section, folding later rows on the same phrase into the first", () => {
    const line = "Maybe take a broader approach, they are like."
    const question = (id, text) => ({
      id,
      kind: "question",
      ref: null,
      title: null,
      sources: ["asked"],
      slug: "ep-a",
      line,
      question: text,
      keys: [],
      keyTitle: null,
    })
    const asked = {
      comeBack: [],
      gotIt: [],
      remember: [
        question("r1", "What does take a broader approach mean?"),
        question("r2", "Why is are like worth learning?"),
        question("r3", "Why isn't it in worth learning?"),
      ],
    }
    const write = third =>
      checkDay(
        answer({
          come_back: { rows: [] },
          got_it: { rows: [] },
          remember: {
            text_zh: "都围绕同一句话。",
            rows: [
              row("r1", "你问它是什么意思、为什么没进值得学：就是把网撒得更广。", "take a broader approach"),
              row("r2", "你问 are like 为什么值得学。", "are like"),
              third,
            ],
          },
        }),
        { picks: asked },
      )
    const folded = write(row("r3", "", "Take a broader approach"))
    assert.deepEqual(
      folded.sections.remember!.rows.map(kept => kept.title),
      ["take a broader approach", "are like"],
    )
    assert.deepEqual(folded.problems, [])
    const twice = write(row("r3", "你问为什么没进值得学。", "take a broader approach"))
    assert.deepEqual(
      twice.sections.remember!.rows.map(kept => kept.title),
      ["take a broader approach", "are like"],
    )
    assert.ok(twice.problems.some(problem => /remember r3: dropped \(same title as r1\)/.test(problem)))
    const sameName = checkDay(
      answer({
        come_back: { rows: [row("c1", "复习时没想起来，练习里也错了。"), row("c2", "")] },
        got_it: { rows: [] },
        remember: { rows: [] },
      }),
      {
        picks: {
          comeBack: [
            { id: "c1", kind: "key", ref: "run#1", title: "run", sources: ["missed_review"] },
            { id: "c2", kind: "key", ref: "run#2", title: "run", sources: ["wrong_practice"] },
          ],
          gotIt: [],
          remember: [],
        },
      },
    )
    assert.deepEqual(
      sameName.sections.comeBack!.rows.map(kept => [kept.title, kept.label]),
      [["run", "Missed in review · missed in practice"]],
    )
    assert.deepEqual(sameName.problems, [])
    const unquoted = checkDay(answer({ come_back: { rows: [row("c1", "复习时没想起来。"), row("c2", "")] } }), {
      picks: {
        comeBack: [
          { id: "c1", kind: "key", ref: "run#1", title: "run", sources: ["missed_review"] },
          { id: "c2", kind: "key", ref: "run#2", title: "run", sources: ["missed_review"], answer: "跑步" },
        ],
        gotIt: [],
        remember: [],
      },
    })
    assert.equal(unquoted.sections.comeBack!.rows.length, 1)
    assert.ok(unquoted.problems.some(problem => /come_back c2: folded into c1, which leaves out .*跑步/.test(problem)))
    const lostFirst = checkDay(answer({ come_back: { rows: [row("c1", "复习时没想起来。"), row("c2", "")] } }), {
      picks: {
        comeBack: [
          { id: "c1", kind: "key", ref: "run#1", title: "run", sources: ["missed_review"], answer: "跑步" },
          { id: "c2", kind: "key", ref: "run#2", title: "run", sources: ["wrong_practice"] },
        ],
        gotIt: [],
        remember: [],
      },
    })
    assert.equal(lostFirst.sections.comeBack, null)
    assert.equal(lostFirst.failed, false)
    assert.match(lostFirst.retryNote!, /lost c1/)
    assert.equal(sameName.retryNote, null)
    const offLine = write(row("r3", "", "takes a broad approach"))
    assert.equal(
      checkDay(
        answer({
          come_back: { rows: [] },
          got_it: { rows: [] },
          remember: {
            rows: [
              row("r1", "你问它的意思。", "takes a broad approach"),
              row("r2", "你问 are like。", "are like"),
              row("r3", "", "takes a broad approach"),
            ],
          },
        }),
        { picks: asked },
      ).retryNote?.includes("lost r1"),
      true,
    )
    assert.equal(offLine.retryNote, null)
    const withSaved = checkDay(
      answer({
        come_back: { rows: [] },
        got_it: { rows: [] },
        remember: {
          rows: [row("r1", "你问它是什么意思：就是把网撒得更广。", "take a broader approach"), row("r2", "")],
        },
      }),
      {
        picks: {
          comeBack: [],
          gotIt: [],
          remember: [
            asked.remember[0],
            { id: "r2", kind: "key", ref: "broader approach#1", title: "Take a broader approach", sources: ["saved"] },
          ],
        },
      },
    )
    assert.deepEqual(
      withSaved.sections.remember!.rows.map(kept => [kept.title, kept.label]),
      [["take a broader approach", "Asked the mentor · saved"]],
    )
    const apart = write(row("r3", "你问为什么没进值得学。", "broader"))
    assert.deepEqual(
      apart.sections.remember!.rows.map(kept => kept.title),
      ["take a broader approach", "are like", "broader"],
    )
  })

  it("asks again when nothing at all could be kept", () => {
    const empty = { rows: [] }
    const result = checkDay(
      answer({ remember: empty, got_it: empty, come_back: empty, next: { text_zh: "", off_list: "", row_zh: "" } }),
      { picks },
    )
    assert.equal(result.failed, true)
    assert.match(result.retryNote!, /no row/)
  })
})

describe("shadowing in the day's record", () => {
  const summary = {
    day: "2026-12-06",
    listened: [],
    listenedSeconds: 0,
    finished: [],
    review: {
      cards: 3,
      fresh: 0,
      reviewed: 3,
      rightFirst: 2,
      learned: 0,
      missedFirst: [{ lemmaKey: "to be fair", senseNo: 0, display: "to be fair" }],
    },
    saved: [],
    explained: [],
    asked: [],
    practice: { answered: 0, right: 0 },
    shadowed,
    lastActivityAt: "2026-12-06T14:00:00.000Z",
  }
  const titles = new Map([["to be fair#0", "to be fair"]])
  const noNext = { listMissed: null, offChoices: [], listNext: null }
  const message = dayMessage({
    summary,
    episodeName: new Map(),
    titles,
    profile: [],

    next: noNext,
  })

  it("lists the lines read aloud and the words not read well, with what went wrong in each", () => {
    assert.match(
      message,
      /<shadowed>\nlines read aloud after the original: 12 \(50 takes\)\nbest take of each line with every word clear: 5 of 12\nwords not read well, most often first:\n/,
    )
    assert.match(
      message,
      /- candidate: 19 of 20 takes not read well — the syllable “dɪ” dropped: came out as “kæn·deɪt” for “kæn·dɪ·deɪt”; still off at the last take in 3 line\(s\)\n/,
    )
    assert.match(
      message,
      /- manager: 4 of 6 takes not read well — the “n” not clear in “mæn·ə·dʒɚ”; a later take of the same line got it right in 2 line\(s\)\n/,
    )
    assert.match(message, /\nwords left out in some takes: the \(3 of 40\)\n<\/shadowed>/)
    assert.doesNotMatch(message, /- the: /)
  })

  it("puts a day with both review and shadowing in one message", () => {
    assert.match(message, /<missed_in_review>\n- to be fair#0/)
    assert.match(message, /<shadowed>\nlines read aloud/)
  })

  it("carries no score, and tells the model never to give one", () => {
    const block = message.slice(message.indexOf("<shadowed>"), message.indexOf("</shadowed>"))
    assert.doesNotMatch(block, /score|accuracy|%/i)
    assert.match(DAY_SYSTEM, /Never give a pronunciation score, a percentage or a grade/)
    assert.match(DAY_SYSTEM, /and <shadowed> are everything they did that day/)
    assert.doesNotMatch(DAY_SYSTEM, /pronunciation out/)
  })

  it("says how an ending, a low word and a later fix read", () => {
    const words = [
      { ...manager, word: "get", kind: "ending", sound: "t", say: "gɛt", fixed: 0 },
      { ...manager, word: "was", kind: "unclear", sound: null, say: "wʌz", fixed: 0 },
    ]
    const text = dayMessage({
      summary: { ...summary, shadowed: { ...shadowed, words } },
      episodeName: new Map(),
      titles,
      profile: [],

      next: noNext,
    })
    assert.match(text, /- get: 4 of 6 takes not read well — the “t” at the end not sounded in “gɛt”\n/)
    assert.match(text, /- was: 4 of 6 takes not read well — not clear overall \(“wʌz”\), no single sound stands out\n/)
  })

  it("says so when every word came out clear", () => {
    const text = dayMessage({
      summary: { ...summary, shadowed: { lines: 2, takes: 2, lineDays: 2, clean: 2, words: [] } },
      episodeName: new Map(),
      titles,
      profile: [],

      next: noNext,
    })
    assert.match(
      text,
      /best take of each line with every word clear: 2 of 2\nno word stood out as not read well\n<\/shadowed>/,
    )
  })
})

describe("shadowing in the weekly summary", () => {
  const input = {
    today: "2026-12-14",
    week: { start: "2026-12-07", end: "2026-12-13" },
    changed: [],
    saves: [],
    listened: [],
    practise: [],
    shadowing: shadowed,
    shadowingBefore: [
      {
        word: "candidate",
        named: true,
        now: { takes: 20, dark: 19 },
        weeks: [
          { start: "2026-11-30", takes: 12, dark: 12 },
          { start: "2026-11-23", takes: 3, dark: 1 },
        ],
      },
      { word: "curious", named: true, now: null, weeks: [] },
      {
        word: "manager",
        named: false,
        now: { takes: 6, dark: 4 },
        weeks: [{ start: "2026-11-30", takes: 2, dark: 2 }],
      },
    ],
    shadowCandidates: ["candidate", "manager"],
  }
  const message = summaryMessage(input)

  it("lists last week's words, marks the ones that can be practised, and carries no score", () => {
    assert.match(
      message,
      /<shadowing>\nlines read aloud after the original: 12 \(50 takes\)\nbest take of each line each day with every word clear: 5 of 12\nwords not read well, most often first:\n- candidate: 19 of 20 takes not read well — the syllable “dɪ” dropped: came out as “kæn·deɪt” for “kæn·dɪ·deɪt”; still off at the last take in 3 line\(s\) \[can practise\]\n/,
    )
    assert.match(message, /- manager: 4 of 6 takes not read well — .* \[can practise\]\n/)
    assert.match(message, /\nwords left out in some takes: the \(3 of 40\)\n<\/shadowing>/)
    const block = message.slice(message.indexOf("<shadowing>"), message.indexOf("</shadowing_before>"))
    assert.doesNotMatch(block, /score|accuracy|%/i)
    assert.match(SUMMARY_SYSTEM, /Never give a pronunciation score, a percentage or a grade/)
    assert.doesNotMatch(SUMMARY_SYSTEM, /pronunciation out/)
  })

  it("puts the weeks before next to last week, for the words the last note named and last week's words", () => {
    assert.match(
      message,
      /<shadowing_before>\n- candidate \(named last week\): last week 19 of 20 takes not read well; week of 2026-11-30: 12 of 12; week of 2026-11-23: 1 of 3\n- curious \(named last week\): not read aloud last week\n- manager: last week 4 of 6 takes not read well; week of 2026-11-30: 2 of 2\n<\/shadowing_before>/,
    )
    assert.match(SUMMARY_SYSTEM, /for each word marked "named last week" in <shadowing_before>, whether it got better/)
  })

  it("says none without shadowing", () => {
    const none = summaryMessage({ ...input, shadowing: noShadow, shadowingBefore: [], shadowCandidates: [] })
    assert.match(none, /<shadowing>\(none\)<\/shadowing>/)
    assert.match(none, /<shadowing_before>\(none\)<\/shadowing_before>/)
  })

  it("asks for up to three words to practise, each with a note on what goes wrong and no counts", () => {
    assert.deepEqual(SUMMARY_SCHEMA.required, [
      "lead_zh",
      "activity_zh",
      "patterns",
      "progress",
      "focus_zh",
      "shadow_words",
      "shadow_named",
    ])
    assert.deepEqual(SUMMARY_SCHEMA.properties.shadow_words.items.required, ["word", "note_zh"])
    assert.match(SUMMARY_SYSTEM, /pick up to 3 of the words marked \[can practise\]/)
    assert.match(SUMMARY_SYSTEM, /saying only what goes wrong in this word's pronunciation/)
    assert.match(SUMMARY_SYSTEM, /No counts and no digits in it/)
  })

  const shadow = { candidates: [candidate, manager], words: new Set(["candidate", "manager", "the"]) } as ShadowCheck
  const answer = (over?: object) => ({
    lead_zh: "这周的发音。",
    activity_zh: "听了几集。",
    patterns: { text_zh: "x", rows: [] },
    progress: { text_zh: "y", rows: [] },
    focus_zh: "z",
    shadow_words: [],
    shadow_named: [],
    ...over,
  })

  it("keeps a chosen word's note written in letters", () => {
    const result = checkSummary(
      answer({
        shadow_words: [
          { word: "Candidate", note_zh: "中间的 di 常被吞掉，整个词读成了两拍。" },
          { word: "manager", note_zh: " 中间的 n 没有读清楚。" },
        ],
        shadow_named: ["Candidate", "the", "zebra", "candidate"],
      }),
      { changed: [], practise: [], shadow } as SummaryCheck,
    )
    assert.deepEqual(result.shadowWords, [
      { word: "candidate", noteZh: "中间的 di 常被吞掉，整个词读成了两拍。" },
      { word: "manager", noteZh: "中间的 n 没有读清楚。" },
    ])
    assert.deepEqual(result.shadowNamed, ["candidate", "the"])
  })

  it("empties a note that carries phonetic symbols or a number", () => {
    const result = checkSummary(
      answer({
        shadow_words: [
          { word: "candidate", note_zh: "把 /dɪ/ 读成了 /ti/。" },
          { word: "manager", note_zh: "20 次里 4 次 /n/ 没读清。" },
        ],
      }),
      { changed: [], practise: [], shadow } as SummaryCheck,
    )
    assert.deepEqual(result.shadowWords, [
      { word: "candidate", noteZh: "" },
      { word: "manager", noteZh: "" },
    ])
    assert.equal(result.problems.filter(problem => /shadow words: note for/.test(problem)).length, 2)
    const said = checkSummary(answer({ shadow_words: [{ word: "manager", note_zh: "读成了 /mæn·dʒɚ/。" }] }), {
      changed: [],
      practise: [],
      shadow,
    } as SummaryCheck)
    assert.deepEqual(said.shadowWords, [{ word: "manager", noteZh: "" }])
  })

  it("drops a word that is not a candidate, one chosen twice, and anything past three", () => {
    const more = ["share", "hiring"].map(word => ({ ...manager, word }))
    const result = checkSummary(
      answer({
        shadow_words: [
          { word: "the", note_zh: "没读出来。" },
          { word: "candidate", note_zh: "" },
          { word: "candidate", note_zh: "再来一次。" },
          { word: "manager", note_zh: "" },
          { word: "share", note_zh: "" },
          { word: "hiring", note_zh: "" },
        ],
      }),
      {
        changed: [],
        practise: [],
        shadow: { ...shadow, candidates: [candidate, manager, ...more] as ShadowCheck["candidates"] },
      } as SummaryCheck,
    )
    assert.deepEqual(
      result.shadowWords.map(entry => entry.word),
      ["candidate", "manager", "share"],
    )
  })

  it("stores each chosen word with what went wrong and its lines, and names the note's words and the chosen ones", () => {
    const lines = [{ slug: "a", sentence: "A strong candidate would win.", zh: "强的候选人会赢。" }]
    const body = shadowOverview(
      {
        summary: ["这周的发音。"],
        shadowWords: [
          { word: "candidate", noteZh: "中间的 /dɪ/ 常被吞掉。" },
          { word: "gone", noteZh: "" },
        ],
        shadowNamed: ["manager", "candidate"],
      },
      [
        { ...candidate, lines },
        { ...manager, lines: [] },
      ],
    )
    assert.deepEqual(body, {
      words: [{ word: "candidate", noteZh: "中间的 /dɪ/ 常被吞掉。", kind: "dropped", sound: "dɪ", lines }],
      named: ["manager", "candidate"],
    })
    const chosenOnly = shadowOverview(
      { summary: ["这周的发音。"], shadowWords: [{ word: "candidate", noteZh: "" }], shadowNamed: ["manager"] },
      [{ ...candidate, lines }],
    )
    assert.deepEqual(chosenOnly.named, ["manager", "candidate"])
  })

  it("names only the chosen words when the summary itself was refused", () => {
    const lines = [{ slug: "a", sentence: "A strong candidate would win.", zh: null }]
    const body = shadowOverview(
      { summary: null, shadowWords: [{ word: "candidate", noteZh: "" }], shadowNamed: ["manager"] },
      [{ ...candidate, lines }],
    )
    assert.deepEqual(body.named, ["candidate"])
    assert.deepEqual(shadowOverview({ summary: null, shadowWords: [], shadowNamed: ["manager"] }, []), {
      words: [],
      named: [],
    })
  })
})

describe("the weekly summary's four sections", () => {
  const changed = [
    {
      kind: "expression",
      id: "e1",
      ref: "pick up#1",
      title: "pick up",
      change: "worse",
      problem: "misread",
      weakness: "literal",
      noteZh: "画像里的评语",
      evidence: [{ id: "r:1", day: "2026-12-08", text: "x" }],
    },
    {
      kind: "expression",
      id: "e2",
      ref: "kind of#0",
      title: "kind of",
      change: "better",
      problem: null,
      weakness: null,
      noteZh: "n",
      evidence: [{ id: "p:4", day: "2026-12-09", text: "x" }],
    },
    {
      kind: "sound",
      id: "s1",
      ref: "curious",
      title: "curious",
      sound: "ri",
      change: "better",
      noteZh: "n",
      evidence: [{ id: "s:2026-12-10:ab", day: "2026-12-10", text: "x" }],
    },
    { kind: "habit", id: "h1", ref: "h1", title: null, change: "new", noteZh: "n", evidence: [] },
  ]
  const practise = [
    { ref: "pick up#1", title: "pick up", weakness: "literal", noteZh: "画像里的评语" },
    { ref: "gone#0", title: "gone", weakness: "not_remembered", noteZh: "没想起来" },
  ]
  const answer = (over?: object) => ({
    lead_zh: "这周你在读懂短语上有进展。",
    activity_zh: "这周你听了不少，也练了跟读。",
    patterns: {
      text_zh: "盲区主要在字面误读。",
      rows: [
        { kind: "expression", ref: "pick up#1", note_zh: "按字面读成了捡起来。" },
        { kind: "expression", ref: "kind of#0", note_zh: "已经好了" },
        { kind: "habit", ref: "h1", note_zh: "会追问用法。" },
      ],
    },
    progress: {
      text_zh: "有两处进步。",
      rows: [
        { kind: "expression", ref: "kind of#0", source: "practice", note_zh: "练习里答对了。" },
        { kind: "sound", ref: "curious", source: "shadowing", note_zh: "中间的 ri 读清了。" },
        { kind: "expression", ref: "kind of#0", source: "review", note_zh: "没有复习证据" },
        { kind: "expression", ref: "pick up#1", source: "review", note_zh: "变差了的" },
      ],
    },
    focus_zh: "下周先把 pick up 练熟。",
    shadow_words: [],
    shadow_named: [],
    ...over,
  })
  const check = (over?: object) => checkSummary(answer(over), { changed, practise } as SummaryCheck)

  it("keeps each section, with rows the code names and labels from the profile", () => {
    const { sections, failed, problems } = check()
    assert.deepEqual(failed, [])
    assert.ok(problems.includes("patterns: over the limit, dropped habit h1"))
    assert.equal(sections.lead, "这周你在读懂短语上有进展。")
    assert.equal(sections.activity, "这周你听了不少，也练了跟读。")
    assert.deepEqual(sections.patterns, {
      textZh: "盲区主要在字面误读。",
      rows: [
        {
          kind: "expression",
          ref: "pick up#1",
          title: "pick up",
          label: "Literal interpretation",
          noteZh: "按字面读成了捡起来。",
        },
      ],
    })
    assert.deepEqual(sections.progress, {
      textZh: "有两处进步。",
      rows: [
        {
          kind: "expression",
          ref: "kind of#0",
          title: "kind of",
          label: "Right in practice",
          noteZh: "练习里答对了。",
        },
        {
          kind: "sound",
          ref: "curious",
          title: "curious",
          label: "Fixed while shadowing",
          noteZh: "中间的 ri 读清了。",
        },
      ],
    })
    assert.equal(sections.focus, "下周先把 pick up 练熟。")
  })

  it("fails only the section that does not hold, and asks again for just that one", () => {
    const result = check({ activity_zh: "这周听了 3 集。", focus_zh: " " })
    assert.deepEqual(result.failed, ["activity", "focus"])
    assert.equal(result.sections.activity, null)
    assert.equal(result.sections.focus, null)
    assert.equal(result.sections.lead, "这周你在读懂短语上有进展。")
    assert.match(result.retryNote!, /activity_zh/)
    assert.match(result.retryNote!, /focus_zh/)
    assert.doesNotMatch(result.retryNote!, /lead_zh/)
  })

  it("only logs a corrective phrase, never fails for it", () => {
    const result = check({ lead_zh: "还是老问题，你就把它读成了字面。" })
    assert.deepEqual(result.failed, [])
    assert.ok(result.problems.some(problem => /还是老问题/.test(problem)))
  })

  it("keeps at most three expressions and one sound in patterns, in the model's order, and no habit row", () => {
    const many = ["a#0", "b#0", "c#0", "d#0"].map(ref => ({
      kind: "expression",
      id: ref,
      ref,
      title: ref,
      change: "worse",
      problem: "p",
      weakness: "literal",
      noteZh: "n",
      evidence: [],
    }))
    const sounds = ["one", "two"].map(ref => ({
      kind: "sound",
      id: ref,
      ref,
      title: ref,
      change: "worse",
      noteZh: "n",
      evidence: [],
    }))
    const result = checkSummary(
      answer({
        patterns: {
          text_zh: "盲区主要在字面误读。",
          rows: [...many, ...sounds].map(entry => ({ kind: entry.kind, ref: entry.ref, note_zh: "x" })),
        },
      }),
      { changed: [...many, ...sounds] },
    )
    assert.deepEqual(
      result.sections.patterns!.rows.map(row => row.ref),
      ["a#0", "b#0", "c#0", "one"],
    )
    assert.ok(result.problems.includes("patterns: over the limit, dropped expression d#0"))
  })

  it("drops a row or fails a sentence that carries phonetic symbols", () => {
    const result = check({
      lead_zh: "这周 /ri/ 常被吞掉。",
      patterns: {
        text_zh: "盲区主要在字面误读。",
        rows: [{ kind: "expression", ref: "pick up#1", note_zh: "pick up 读成了 /pɪk/。" }],
      },
    })
    assert.deepEqual(result.failed, ["lead"])
    assert.deepEqual(result.sections.patterns!.rows, [])
  })

  it("keeps a section with no rows when the week had no evidence for it", () => {
    const result = checkSummary(answer({ progress: { text_zh: "这周还看不出进步。", rows: [] } }), {
      changed: [],
      practise: [],
    } as SummaryCheck)
    assert.deepEqual(result.sections.progress, { textZh: "这周还看不出进步。", rows: [] })
  })
})

describe("changedFromEvidence", () => {
  const week = { start: "2026-11-30", end: "2026-12-06" }
  const facts = new Map([
    ["r:1", { day: "2026-12-01", text: "missed", right: false }],
    ["r:2", { day: "2026-12-02", text: "right", right: true }],
    ["s:1", { day: "2026-12-03", text: "clear", right: true }],
  ])
  const entry = (id, over) => ({
    kind: "expression",
    id,
    lemmaKey: id,
    senseNo: 0,
    problem: "misread",
    weakness: "literal",
    confusedWith: null,
    noteZh: "n",
    createdAt: "2026-11-01T00:00:00.000Z",
    evidence: [],
    ...over,
  })

  it("takes entries with evidence dated in the week: new when made that week, better when right and mastered, else worse", () => {
    const profile = [
      entry("made", { createdAt: "2026-12-02T03:00:00.000Z", evidence: [{ id: "r:1", day: "2026-12-01" }] }),
      entry("fixed", { problem: null, weakness: null, evidence: [{ id: "r:2", day: "2026-12-02" }] }),
      entry("worse", {
        evidence: [
          { id: "r:1", day: "2026-12-01" },
          { id: "r:0", day: "2026-11-20" },
        ],
      }),
      entry("elsewhere", { evidence: [{ id: "r:0", day: "2026-11-20" }] }),
      {
        kind: "pronunciation",
        id: "snd",
        word: "curious",
        sound: "ri",
        noteZh: "n",
        createdAt: null,
        evidence: [{ id: "s:1", day: "2026-12-03" }],
      },
    ]
    const changed = changedFromEvidence({ profile, week, facts })
    assert.deepEqual(
      changed.map(item => [item.kind, item.ref, item.change]),
      [
        ["expression", "made#0", "new"],
        ["expression", "fixed#0", "better"],
        ["expression", "worse#0", "worse"],
        ["sound", "curious", "new"],
      ],
    )
    assert.deepEqual(changed[2].evidence, [{ id: "r:1", day: "2026-12-01", text: "missed" }])
  })
})
