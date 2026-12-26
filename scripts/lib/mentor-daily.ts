import { LEARNER_UTC, dayKey } from "../../shared/day.ts"
import { inert } from "../../shared/inert.ts"
import { promptText } from "../../shared/language.ts"
import { PHONETIC, bare, darkOf } from "../../shared/shadow.ts"
import { WEAKNESSES, WEAKNESS_NAMES } from "../../shared/weakness.ts"
import { dayPicks } from "./day-picks.ts"
import type { digestShadow, shadowCandidates, weekShadow } from "./shadow-digest.ts"
import { SHADOW_WORDS_MAX } from "./shadow-digest.ts"

export const DAILY_VERSION = 3
export const SUMMARY_PARAGRAPHS = 3
export { WEAKNESSES, WEAKNESS_NAMES }
export const NEW_SOUND_LINES_MIN = 2
export const CHANGES = ["new", "better", "worse", "same"]

export interface Evidence {
  id: string
  day: string
}

export interface ProfileExpression {
  key: string
  lemmaKey: string
  senseNo: number
  problem: string | null
  weakness: string | null
  confusedWith: string | null
  change: string
  noteZh: string
  spoken: boolean
  evidence: Evidence[]
}

interface ChangedEntry {
  kind: string
  id: string | null
  ref: string
  change: string
  noteZh: string
  evidence: (Evidence & { text: string })[]
  problem?: string | null
  weakness?: string | null
  confusedWith?: string | null
  sound?: string
}

interface SummaryRow {
  kind: string
  ref: string
  title: string | null
  label: string
  noteZh: string
}

export interface DayRow {
  ref: string
  title: string
  label: string
  zh: string
}
export const DAY_SHADOW_WORDS = 8
export const WEEK_SHADOW_WORDS = 12
export const SHADOW_NAMED_MAX = 12
export const SHADOW_LEFT_OUT_SHOWN = 6

export const senseKey = (lemmaKey, senseNo) => `${lemmaKey}#${senseNo}`

export const parseSenseKey = key => {
  const at = key.lastIndexOf("#")
  if (at <= 0) return null
  const senseNo = Number(key.slice(at + 1))
  return Number.isInteger(senseNo) ? { lemmaKey: key.slice(0, at), senseNo } : null
}

const string = { type: "string" }
const strings = { type: "array", items: string }
const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties,
})

const CHANGE = { type: "string", enum: CHANGES }

const idOf = (ids: Iterable<string>) => ({ type: "string", enum: [...ids, "new"] })

export const profileSchema = ({ soundIds, habitIds }: { soundIds: Iterable<string>; habitIds: Iterable<string> }) =>
  object({
    expressions: {
      type: "array",
      items: object({
        key: string,
        problem: { type: "string", enum: ["missed", "not_understood", "misread", "none"] },
        weakness: { type: "string", enum: [...WEAKNESSES, "none"] },
        confused_with: string,
        change: CHANGE,
        note_zh: string,
        spoken: { type: "boolean" },
        evidence: strings,
      }),
    },
    sounds: {
      type: "array",
      items: object({
        id: idOf(soundIds),
        word: string,
        sound: string,
        note_zh: string,
        change: CHANGE,
        evidence: strings,
      }),
    },
    habits: {
      type: "array",
      items: object({ id: idOf(habitIds), note_zh: string, change: CHANGE, evidence: strings }),
    },
  })

export const lessonSchema = sentenceIds =>
  object({
    items: {
      type: "array",
      items: object({
        id: string,
        questions: {
          type: "array",
          items: object({
            sentence: { type: "string", enum: [...new Set(sentenceIds)] },
            type: { type: "string", enum: ["meaning", "fill", "contrast"] },
            sense: string,
            distractors: {
              type: "array",
              items: object({
                source: { type: "string", enum: ["misread", "sense", "literal", "near", "confused"] },
                sense: string,
                text_zh: string,
                text_en: string,
                why_wrong_zh: string,
              }),
            },
            why_wrong_zh: string,
          }),
        },
      }),
    },
  })

const KIND = { type: "string", enum: ["expression", "sound", "habit"] }

export const SUMMARY_SCHEMA = object({
  lead_zh: string,
  activity_zh: string,
  patterns: object({
    text_zh: string,
    rows: { type: "array", items: object({ kind: KIND, ref: string, note_zh: string }) },
  }),
  progress: object({
    text_zh: string,
    rows: {
      type: "array",
      items: object({
        kind: KIND,
        ref: string,
        source: { type: "string", enum: ["review", "practice", "shadowing"] },
        note_zh: string,
      }),
    },
  }),
  focus_zh: string,
  shadow_words: { type: "array", items: object({ word: string, note_zh: string }) },
  shadow_named: strings,
})

export const DAY_SOURCES = {
  asked: "Asked the mentor",
  explained: "Explained the line",
  saved: "Saved",
  learned: "Learned",
  right_practice: "Right in practice",
  fixed_shadowing: "Fixed while shadowing",
  missed_review: "Missed in review",
  wrong_practice: "Missed in practice",
  shaky: "Still learning",
  still_shadowing: "Still unclear after shadowing",
}
const DAY_SECTION_FIELDS = { remember: "remember", gotIt: "got_it", comeBack: "come_back" }

const daySection = object({
  rows: {
    type: "array",
    items: object({ id: string, title: string, zh: string }),
  },
  text_zh: string,
})

export const DAY_SCHEMA = object({
  lead_zh: string,
  remember: daySection,
  got_it: daySection,
  come_back: daySection,
  next: object({ text_zh: string, off_list: string, row_zh: string }),
})

const NO_PHONETICS =
  "The learner reads respelling, never phonetic symbols: write a sound exactly as the facts give it between “ ”<<zh| (中间的 “dih” 被吞掉，读成了 “kan·dayt”)>>, never IPA and never between slashes, even where a note or sound you are given still has them."

export const PROFILE_SYSTEM =
  promptText(`You maintain the learner profile of one {{language}}-speaking adult who learns English from podcasts. From <new_facts>, what they did since the last update, decide what the profile should now say about their English.

The profile has three kinds of entries:
- expression: one saved sense, keyed like \`pick up#1\`.
  - \`problem\`: \`missed\` (does not catch it by ear), \`not_understood\` (hears it, does not know what it means), \`misread\` (takes it to mean something else) or \`none\` (mastered).
  - \`weakness\`: why, exactly one of these (\`none\` only when problem is none):
    - \`literal\` (Literal interpretation): builds the phrase's meaning from the usual meanings of its words, for example reading be a function of as <<zh|职能团队>><<!zh|a team with a function>>.
    - \`confusion\` (Expression confusion): mixes it up with an expression close in form or meaning, for example pull off and put off. That other expression, in English, goes in \`confused_with\`; otherwise \`confused_with\` is "".
    - \`context\` (Context misinterpretation): knows one meaning but misses what it does in this line, for example the direction of take someone on a journey.
    - \`nuance\` (Missed nuance): the basic meaning is right but the tone, degree, implication or feeling is lost.
    - \`usage\` (Usage difficulty): understands it but cannot use it in their own speaking or writing. No \`problem\` describes this: give \`not_understood\`, and let note_zh say that they understand it and what they cannot do with it yet.
    - \`not_remembered\` (Not remembered yet): did not recall it in review and wrote no wrong reading.
    Judge each expression on its own evidence and never put different kinds of mistake under one weakness to make them look alike: each weakness gets its own kind of practice.
  - \`note_zh\`: one or two sentences on exactly where the trouble is, concrete enough to write a wrong option from (what the learner took it to mean).
  - \`spoken\`: whether it is common in everyday conversation, not only in writing or formal speech.
- sound (from s: facts only): one word the learner does not read clearly after the original audio. \`word\` in lower case as written; \`sound\` exactly as the fact writes it between “ ”, without them. A word the fact calls not clear overall or left out has no single sound: give no new entry for it, but still update one already in <profile>, keeping its \`sound\`. A new entry needs the word unclear in at least two different lines, with the facts of all of them in \`evidence\`.
- habit (from c:, m: and a: facts): one learning habit, for example <<zh|会追问一个说法在别的场合怎么用>><<!zh|asking how a phrase is used in other situations>>. Asking is a habit, never proof that an expression is understood or mastered.

\`change\` is what these facts did to the entry: \`new\` (not in <profile>), \`better\`, \`worse\`, or \`same\` (returned only to give it a weakness).

Return only entries that are new or change, plus every expression in <must_tag>, each with a weakness other than none, its problem and a note (keep its note when nothing new is known).
\`evidence\` lists the ids of the <new_facts> the entry rests on, exactly as written; nothing else counts, and only a <must_tag> expression may have none. An a: fact is weak evidence: it can support a judgement, never on its own make an expression not mastered.
A right answer is evidence too: when they now get an expression right, soften its note or set its problem to none; when a later take reads a word clearly, the sound got better.
Use only keys in <saved>. Keep an existing sound's or habit's id when you update it; one not in <profile> has the id "new", exactly that word, never one you make up.
<goal> decides nothing here.
Write note_zh in {{language}}, quoting English words as they are. ${NO_PHONETICS}`)

export const LESSON_SYSTEM =
  promptText(`You write this week's practice questions for one {{language}}-speaking adult learning English from podcasts. Each item in <items> is a saved expression they have not mastered, with its weakness. Write 3 or 4 questions per item; code checks every question and drops what does not fit.

Every question:
- \`sentence\` is that id as written in the brackets (for example Q1), never the sentence's text. Use only that item's ids, different sentences where possible, never the same one twice for one type, never one listed under "avoid". When several fit, prefer those closest to the situations <goal> describes; <goal> may be empty, and no text mentions it.
- \`sense\` is the id of the listed sense the expression has in that sentence. Ask only where it carries a listed sense, not where the same words do something else ("not that big" meaning "not very big"). A saved sense listed on a sentence is the one.

Types:
- meaning: what it means here; \`sense\` is the right answer. 2 or 3 \`distractors\` that read differently from each other and from it, each with why_wrong_zh: one or two sentences to the learner<<zh| (你)>> pointing at the mistake. Sources:
  - misread: the learner's own wrong reading, from the item's trouble lines. When one starts with misread or quotes what they wrote (wrote “…” for “…”), every meaning question has one; with neither, use no misread option.
  - sense: another listed sense of the same word; its id in \`sense\`, text_zh "".
  - literal: the word-by-word reading.
  - near: almost right but loses the tone, degree or implication.
  - confused: the meaning of the expression it is confused with.
  The other sources give a short {{language}} gloss in text_zh.
- fill: the expression is blanked and the learner picks it from four. Exactly 3 distractors, each source "near", text_en an English expression in dictionary form that looks or means close but does not fit this sentence, why_wrong_zh one sentence on why.
- contrast: only on a sentence marked as holding the confused expression; the learner picks which of the two fills the blank. why_wrong_zh: one or two sentences on why the practised expression does not fit there. sense and distractors empty.

Each weakness needs its own mix, or code leaves the item out:
- ${WEAKNESS_NAMES.literal}: meaning questions, at least one with a literal option.
- ${WEAKNESS_NAMES.confusion}: at least one contrast question when a contrast sentence is listed, otherwise a meaning question with a confused option.
- ${WEAKNESS_NAMES.context}: meaning questions on sentences from different episodes, at least three when listed.
- ${WEAKNESS_NAMES.nuance}: meaning questions, at least one with a near option.
- ${WEAKNESS_NAMES.usage}: fill questions only.
- ${WEAKNESS_NAMES.not_remembered}: at least one meaning and one fill question.
Leave fields that do not apply as "" or [].`)

export const PATTERN_LIMITS = { expression: 3, sound: 1, habit: 0 }
export const PROGRESS_MAX = 3
const PLAIN_WORDS =
  "Labels in these blocks (what changed, weakness names, where a row comes from) are for you, not words for the learner: in the *_zh fields say what happened in full, everyday {{language}}, and never shorten it into a word people do not say<<zh| (老犯的错误, 以前总答错的表达; a line read aloud is 一句, never 一行)>>."

export const SUMMARY_SYSTEM =
  promptText(`You write the weekly review for one {{language}}-speaking adult who learns English from podcasts: last week, Monday to Sunday. It is for reflecting and adjusting, read in 30 to 60 seconds. Write the *_zh fields in {{language}}, to the learner<<zh| (你)>>: candid and personal, never like a teacher marking homework; say what is holding them back, not what they did wrong again. No greeting, no sign-off.

<changed> holds the profile entries last week's evidence changed: what changed (new, better, worse, or still: not mastered and met again), the weakness, and the evidence in the learner's own words. Nothing else counts as evidence. <saved_last_week> and <listened_last_week> are what they saved and heard; <practise_next> is the list they will practise. ${PLAIN_WORDS}

- lead_zh: one sentence that sums up the week.
- activity_zh: one sentence on what they learned last week (topics, kinds of expressions), never a number: the page shows the counts.
- patterns: the habits and blind spots last week showed. text_zh: one or two sentences grouping blind spots by weakness, saying what goes wrong in each group and how they differ when there are several. rows: the key points only, at most ${PATTERN_LIMITS.expression} expressions and ${PATTERN_LIMITS.sound} sound; an expression only when new, worse or still; a habit goes in text_zh, never a row; asking the mentor is a habit, never progress. A sound row gives the pattern across the words and, for each word marked "named last week" in <shadowing_before>, whether it got better.
- progress: progress the evidence proves. text_zh: one or two sentences. rows: at most ${PROGRESS_MAX}, the most telling, only expressions and sounds that are better, with \`source\` review (right in review, above all one missed before), practice or shadowing (a word read clearly later), which must be in that entry's evidence.
- focus_zh: one sentence on where effort pays off most from here on, without naming a week; the practise list follows it on the page.
In rows, \`kind\` and \`ref\` are exactly as <changed> writes them, and note_zh is one sentence on what goes wrong (for an expression, what the learner took it to mean; for a sound, as above) or what changed.
A section with no evidence gets one honest sentence in text_zh and no rows. Never give a pronunciation score, a percentage or a grade. ${NO_PHONETICS}

<shadowing> is what they read aloud after the original audio last week and the words that did not come out clearly; <shadowing_before> is how those words, and the words your last note named or gave to practise, went before. \`shadow_named\` lists every word from either that your text or rows name.
\`shadow_words\`: pick up to ${SHADOW_WORDS_MAX} of the words marked [can practise] that best show last week's pronunciation problem, each with note_zh: one short sentence saying only what goes wrong in this word's pronunciation (which part is swallowed or unclear, and what it came out as when given). No counts and no digits in it. [] when no word is marked.`)

export const TITLE_WORDS_MAX = 6

export const DAY_SYSTEM =
  promptText(`You write one day's learning notes for one {{language}}-speaking adult who learns English from podcasts. <listened>, <missed_in_review>, <learned>, <saved>, <explained>, <asked>, <practice> and <shadowed> are everything they did that day. The notes are for consolidating it, read in 15 to 30 seconds. Write the *_zh fields in {{language}}, to the learner<<zh| (你)>>, like someone who sat beside them while they studied and cares how it went: warm, specific, about this person and this day, not a report. The page already shows how long they listened, which episodes and how many they saved, so never write those, and never invent, estimate or add up a number. No greeting, no sign-off.

\`lead_zh\` opens the notes: one sentence, with no digits in it, not even in a name, naming something real from the day (what they were curious about, what clicked, what was hard); when <asked> has questions, it says what they asked about.

Three sections whose rows the code has already chosen, in order, in <come_back_rows>, <got_it_rows> and <remember_rows>: write exactly one row per id, and no others. \`zh\` is one sentence, by what the row is:
- missed in review: its line in <missed_in_review> has what they wrote, which you quote exactly, and a translation of the whole sentence; say what the expression really means there. With nothing written, say they did not catch it by ear or did not recall it, as the line says. Missed in practice: what it means and what to watch for; which option they chose is not given, so never say.
- still learning, or saved and asked or explained: what still trips them about it.
- a question: restate in a short clause what they asked<<zh| (你问…)>>, then a short answer of your own; the one they got that day is not given, so never refer to it. Any other row that gives a question after “asked:” also opens by restating it<<zh| (你问…)>>.
- a line explained: what made the line hard and what it says.
- saved: what it means in that line.
- learned, right in practice: that they have it now, and what used to trip them only when <profile> says so. Fixed while shadowing: only <<zh|今天纠正过来了>><<!zh|that they corrected it today>>, never progress or mastery.
- still unclear after shadowing: which sound is still unclear, or that the whole word is when no single sound stands out.
\`title\` is "" except on a question or a line explained, where it is the phrase the row is about, at most ${TITLE_WORDS_MAX} words, copied from the line or the question.
Rows in one section about the same phrase show as one row: question rows asking about one phrase, on one line or on several, all take that phrase as their title, and rows listed with the same “title” are the same phrase. The first of them covers every one of them in one sentence, restating each question and quoting exactly what each one wrote, and the later ones' \`zh\` is "".
A section with rows has \`text_zh\`: at most two sentences, first what ties its rows together or how that part of the day went, then, when the day's facts or the profile back it, one thing to do (an English sentence to say, a way to remember the whole phrase, what to listen for). "" when it has no rows.
${NO_PHONETICS} Never give a pronunciation score, a percentage or a grade.
${PLAIN_WORDS}

\`next\` is the one next step:
- <list_missed> names an item: write about it. off_list "", text_zh one sentence on what to do with it, row_zh one sentence on where it trips them.
- Otherwise you may pick one item from <off_list_choices> that matters more today: off_list is its key or word exactly as listed, text_zh one sentence on what to watch for next time, row_zh one sentence on what went wrong today.
- With no pick, write about <list_next> (never an off_list pick) with off_list "". When it is none too, all three "".`)

export { dayPicks }

export const ASKED_MAX = 20

const quoted = value => `“${value}”`

export const lineKeys = (units, slug, sentenceText) => [
  ...new Set(
    units
      .filter(unit => unit.slug === slug && unit.sentenceText === sentenceText)
      .map(unit => senseKey(unit.lemmaKey, unit.senseNo)),
  ),
]

export const questionFact = ({ question, sentenceText, episode, keys }) =>
  `asked the mentor about ${quoted(sentenceText)} in 《${episode}》` +
  (keys.length ? ` (saved from this line: ${keys.join(", ")})` : "") +
  `: ${quoted(question)}`

export const analysisFact = ({ sentenceText, episode, keys }) =>
  `had the mentor explain ${quoted(sentenceText)} in 《${episode}》` +
  (keys.length ? ` (saved from this line: ${keys.join(", ")})` : "") +
  " — weak evidence: on its own it never shows an expression is not mastered"

const takeLine = take => {
  const dark = darkOf(take)
  const words = take.words.flatMap((word, i) => {
    const entry = dark[i]
    if (!entry) return []
    const said = entry.kind === "unheard" ? "left out" : SHADOW_KIND[entry.kind](entry)
    return [`${bare(word.text)} — ${said}`]
  })
  return words.length ? words.join("; ") : "every word clear"
}

export const shadowFact = ({ episode, sentence, takes }) =>
  `read aloud after the original ${quoted(sentence)} in 《${episode}》, ${takes.length} take${takes.length === 1 ? "" : "s"}` +
  (takes.length === 1
    ? `: ${takeLine(takes[0])}`
    : `; first take: ${takeLine(takes[0])}; last take: ${takeLine(takes.at(-1))}`)

export const recentQuestions = (questions, { start, end }, max = ASKED_MAX) =>
  questions.filter(question => question.day >= start && question.day <= end).slice(-max)

const lines = (tag, rows) => (rows.length ? [`<${tag}>`, ...rows, `</${tag}>`] : [`<${tag}>(none)</${tag}>`])

const SHADOW_KIND = {
  dropped: entry => `the syllable “${entry.sound}” dropped: came out as “${entry.said}” for “${entry.say}”`,
  ending: entry => `the “${entry.sound}” at the end not sounded in “${entry.say}”`,
  sound: entry => `the “${entry.sound}” not clear in “${entry.say}”`,
  unclear: entry =>
    entry.say ? `not clear overall (“${entry.say}”), no single sound stands out` : "not clear overall",
}

const shadowWordLine = entry =>
  `- ${entry.word}: ${entry.dark} of ${entry.takes} takes not read well — ${SHADOW_KIND[entry.kind](entry)}` +
  (entry.fixed ? `; a later take of the same line got it right in ${entry.fixed} line(s)` : "") +
  (entry.still ? `; still off at the last take in ${entry.still} line(s)` : "")

const shadowLines = (tag, digest, { best, max, canPractise = [] as string[] }) => {
  const unclear = digest.words.filter(entry => entry.kind !== "unheard")
  const leftOut = digest.words.filter(entry => entry.kind === "unheard")
  return lines(
    tag,
    digest.takes > 0
      ? [
          `lines read aloud after the original: ${digest.lines} (${digest.takes} takes)`,
          `${best} with every word clear: ${digest.clean} of ${digest.lineDays}`,
          ...(unclear.length
            ? [
                "words not read well, most often first:",
                ...unclear
                  .slice(0, max)
                  .map(entry => shadowWordLine(entry) + (canPractise.includes(entry.word) ? " [can practise]" : "")),
              ]
            : ["no word stood out as not read well"]),
          ...(leftOut.length
            ? [
                "words left out in some takes: " +
                  leftOut
                    .slice(0, SHADOW_LEFT_OUT_SHOWN)
                    .map(entry => `${entry.word} (${entry.dark} of ${entry.takes})`)
                    .join(", "),
              ]
            : []),
        ]
      : [],
  )
}

const shadowBeforeLine = entry =>
  `- ${entry.word}${entry.named ? " (named last week)" : ""}: ` +
  [
    entry.now ? `last week ${entry.now.dark} of ${entry.now.takes} takes not read well` : "not read aloud last week",
    ...entry.weeks.map(week => `week of ${week.start}: ${week.dark} of ${week.takes}`),
  ].join("; ")

const profileLine = entry => {
  if (entry.kind === "pronunciation") return `- [${entry.id}] sound: ${entry.word} “${entry.sound}” · ${entry.noteZh}`
  if (entry.kind === "habit") return `- [${entry.id}] habit: ${entry.noteZh}`
  return (
    `- [${entry.key}] problem: ${entry.problem ?? "none"} · weakness: ${entry.weakness ?? "none"}` +
    (entry.confusedWith ? ` · confused with: ${entry.confusedWith}` : "") +
    ` · spoken: ${entry.spoken === null ? "unknown" : entry.spoken ? "yes" : "no"} · ${entry.noteZh}`
  )
}

export const profileMessage = ({
  today,
  goal,
  saved,
  profile,
  facts,
  mustTag = [] as { key: string; text: string }[],
}) =>
  [
    `Today is ${today} (${LEARNER_UTC}).`,
    "",
    ...lines(
      "saved",
      saved.map(
        entry => `- ${entry.key} “${entry.display}” — ${entry.senseZh ?? "?"} (saved in ${entry.episodes} episode(s))`,
      ),
    ),
    "",
    ...lines("profile", profile.map(profileLine)),
    "",
    ...lines(
      "must_tag",
      mustTag.map(entry => `- ${entry.key} — ${entry.text}`),
    ),
    "",
    ...lines("goal", goal ? [inert(goal)] : []),
    "",
    ...lines(
      "new_facts",
      facts.map(fact => `- [${fact.id}] ${fact.day} ${fact.text}`),
    ),
  ].join("\n")

const nonEmpty = value => (typeof value === "string" ? value.trim() : "")

const NO_SHADOW: ReturnType<typeof digestShadow> = { lines: 0, takes: 0, lineDays: 0, clean: 0, words: [] }

export const mergeEvidence = (old: Evidence[], added: Evidence[]) => {
  const merged = new Map(old.map(entry => [entry.id, entry] as const))
  for (const entry of added) if (!merged.has(entry.id)) merged.set(entry.id, entry)
  return [...merged.values()]
}

export const checkProfile = (answer, { saved, facts, mustTag = new Set(), sounds = new Map(), habits = new Map() }) => {
  const problems: string[] = []
  const evidenceOf = (ids, where) => {
    const known = (Array.isArray(ids) ? ids : []).filter(id => facts.has(id))
    const unknown = (Array.isArray(ids) ? ids : []).filter(id => !facts.has(id))
    if (unknown.length) problems.push(`${where}: dropped unknown evidence ${unknown.join(", ")}`)
    return [...new Set(known)].map(id => ({ id, day: facts.get(id).day }))
  }
  const changeOf = value => (CHANGES.includes(value) ? value : "same")

  const expressions: ProfileExpression[] = []
  const seenKeys = new Set()
  for (const entry of answer.expressions ?? []) {
    const where = `expression ${entry.key}`
    const ref = parseSenseKey(String(entry.key))
    if (!ref || !saved.has(entry.key)) {
      problems.push(`${where}: not a saved expression`)
      continue
    }
    if (seenKeys.has(entry.key)) {
      problems.push(`${where}: listed twice`)
      continue
    }
    const evidence = evidenceOf(entry.evidence, where)
    const noteZh = nonEmpty(entry.note_zh)
    if (!noteZh || (evidence.length === 0 && !mustTag.has(entry.key))) {
      problems.push(`${where}: ${noteZh ? "no evidence among the new facts" : "empty note"}`)
      continue
    }
    seenKeys.add(entry.key)
    const problem = entry.problem === "none" ? null : entry.problem
    const weakness = problem && WEAKNESSES.includes(entry.weakness) ? entry.weakness : null
    if (problem && !weakness) problems.push(`${where}: not mastered and no weakness`)
    expressions.push({
      key: entry.key,
      ...ref,
      problem,
      weakness,
      confusedWith: weakness === "confusion" ? nonEmpty(entry.confused_with) || null : null,
      change: changeOf(entry.change),
      noteZh,
      spoken: Boolean(entry.spoken),
      evidence,
    })
  }
  for (const key of mustTag) if (!seenKeys.has(key)) problems.push(`must tag ${key}: not returned; next week`)

  const others = <F extends string>(entries, existing, label: string, fields: F[]) => {
    const kept: ({ id: string | null; noteZh: string; change: string; evidence: Evidence[] } & Record<F, string>)[] = []
    for (const entry of entries ?? []) {
      const isNew = entry.id === "new" || (entry.change === "new" && !existing.has(entry.id))
      const where = `${label} ${isNew ? `“${entry.note_zh}”` : entry.id}`
      if (!isNew && !existing.has(entry.id)) {
        problems.push(`${where}: no such ${label}`)
        continue
      }
      const values = Object.fromEntries(fields.map(field => [field, nonEmpty(entry[field])])) as Record<F, string>
      const noteZh = nonEmpty(entry.note_zh)
      const evidence = evidenceOf(entry.evidence, where)
      const missing = [...fields.filter(field => !values[field]), ...(noteZh ? [] : ["note"])]
      if (missing.length || evidence.length === 0) {
        problems.push(`${where}: ${missing.length ? `no ${missing.join(", ")}` : "no evidence among the new facts"}`)
        continue
      }
      kept.push({
        id: isNew ? null : entry.id,
        ...values,
        noteZh,
        change: changeOf(entry.change),
        evidence,
      })
    }
    return kept
  }
  return {
    expressions,
    sounds: others(answer.sounds, sounds, "sound", ["word", "sound"])
      .filter(entry => {
        const kept = entry.id !== null || linesOf(entry.evidence) >= NEW_SOUND_LINES_MIN
        if (!kept) problems.push(`sound ${entry.word}: unclear in one line only`)
        return kept
      })
      .map(entry => ({ ...entry, word: entry.word.toLowerCase() })),
    habits: others(answer.habits, habits, "habit", []),
    problems,
  }
}

const linesOf = evidence => new Set(evidence.map(({ id }) => id.split(":").at(-1))).size

export const mustTag = ({ profile, misses, saved }) => {
  const entries = new Map<string, { problem?: string | null; weakness?: string | null }>(
    profile.filter(entry => entry.kind === "expression").map(entry => [senseKey(entry.lemmaKey, entry.senseNo), entry]),
  )
  const keys = new Set([...entries].filter(([, entry]) => entry.problem && !entry.weakness).map(([key]) => key))
  for (const card of misses.keys()) {
    const at = card.lastIndexOf("\u0000")
    const key = senseKey(card.slice(0, at), Number(card.slice(at + 1)))
    if (!entries.get(key)?.problem) keys.add(key)
  }
  return [...keys].filter(key => saved.has(key)).sort()
}

export const changedThisWeek = ({ written, facts, profile }) => {
  const weekEvidence = evidence =>
    evidence.filter(item => facts.has(item.id)).map(item => ({ ...item, text: facts.get(item.id).text }))
  const changed: ChangedEntry[] = []
  const listed = new Set()
  for (const entry of written.expressions) {
    const evidence = weekEvidence(entry.evidence)
    const change = entry.change === "same" ? (entry.problem && evidence.length ? "still" : null) : entry.change
    if (!change) continue
    listed.add(entry.key)
    changed.push({
      kind: "expression",
      id: entry.id,
      ref: entry.key,
      change,
      problem: entry.problem,
      weakness: entry.weakness,
      confusedWith: entry.confusedWith,
      noteZh: entry.noteZh,
      evidence,
    })
  }
  for (const entry of written.sounds)
    if (entry.change !== "same")
      changed.push({
        kind: "sound",
        id: entry.id,
        ref: entry.word,
        sound: entry.sound,
        change: entry.change,
        noteZh: entry.noteZh,
        evidence: weekEvidence(entry.evidence),
      })
  for (const entry of written.habits)
    if (entry.change !== "same")
      changed.push({
        kind: "habit",
        id: entry.id,
        ref: entry.id,
        change: entry.change,
        noteZh: entry.noteZh,
        evidence: weekEvidence(entry.evidence),
      })
  for (const entry of profile) {
    if (entry.kind !== "expression" || !entry.problem) continue
    const key = senseKey(entry.lemmaKey, entry.senseNo)
    if (listed.has(key)) continue
    const evidence = [...facts]
      .filter(([, fact]) => fact.keys?.includes(key))
      .map(([id, fact]) => ({ id, day: fact.day, text: fact.text }))
    if (evidence.length === 0) continue
    changed.push({
      kind: "expression",
      id: entry.id,
      ref: key,
      change: "still",
      problem: entry.problem,
      weakness: entry.weakness ?? null,
      confusedWith: entry.confusedWith ?? null,
      noteZh: entry.noteZh,
      evidence,
    })
  }
  return changed
}

export const changedFromEvidence = ({ profile, week, facts }) => {
  const inWeek = day => day >= week.start && day <= week.end
  const madeInWeek = at => at === null || inWeek(dayKey(new Date(at)))
  const changed: ChangedEntry[] = []
  for (const entry of profile) {
    const evidence = (entry.evidence ?? [])
      .filter(item => inWeek(item.day))
      .map(item => ({ ...item, text: facts.get(item.id)?.text ?? "(read in an earlier run)" }))
    if (evidence.length === 0 || !["expression", "pronunciation", "habit"].includes(entry.kind)) continue
    const right = evidence.some(item => facts.get(item.id)?.right)
    const change = madeInWeek(entry.createdAt ?? null)
      ? "new"
      : right && (entry.kind !== "expression" || !entry.problem)
        ? "better"
        : "worse"
    if (entry.kind === "expression")
      changed.push({
        kind: "expression",
        id: entry.id,
        ref: senseKey(entry.lemmaKey, entry.senseNo),
        change,
        problem: entry.problem,
        weakness: entry.weakness ?? null,
        confusedWith: entry.confusedWith ?? null,
        noteZh: entry.noteZh,
        evidence,
      })
    else if (entry.kind === "pronunciation")
      changed.push({
        kind: "sound",
        id: entry.id,
        ref: entry.word,
        sound: entry.sound,
        change,
        noteZh: entry.noteZh,
        evidence,
      })
    else changed.push({ kind: "habit", id: entry.id, ref: entry.id, change, noteZh: entry.noteZh, evidence })
  }
  return changed
}

export const lessonMessage = ({ today, goal, items }) =>
  [
    `Today is ${today} (${LEARNER_UTC}).`,
    "",
    ...lines("goal", goal ? [inert(goal)] : []),
    "",
    "<items>",
    ...items.flatMap(item => [
      `<item id="${item.id}">`,
      `expression: ${item.label}`,
      `weakness: ${WEAKNESS_NAMES[item.weakness] ?? item.weakness}` +
        (item.confusedWith ? ` — confused with “${item.confusedWith}”` : ""),
      ...(item.noteZh ? [`profile note: ${item.noteZh}`] : []),
      ...item.trouble.map(line => `trouble: ${line}`),
      "sentences:",
      ...item.sentences.map(
        sentence =>
          `- [${sentence.id}] 《${sentence.episode}》 “${sentence.text}” — ` +
          (sentence.contrast
            ? `holds “${sentence.span}”, the expression it is confused with: only a contrast question here`
            : `span “${sentence.span}” — ` +
              (sentence.savedSense
                ? `saved sense ${sentence.savedSense.id}: ${sentence.savedSense.zh}`
                : `senses: ${sentence.senses.map(sense => `${sense.id} ${sense.zh}`).join(" · ") || "none known"}`)),
      ),
      ...(item.avoid.length ? ["avoid:", ...item.avoid.map(text => `- “${text}”`)] : []),
      "</item>",
    ]),
    "</items>",
  ].join("\n")

const profileLines = profile =>
  lines(
    "profile",
    profile.map(entry => `- ${entry.key}: ${entry.problem ?? "none"} — ${entry.noteZh}`),
  )

const CHANGE_WORDS = { new: "new", better: "better", worse: "worse", still: "still not mastered" }

const changedLine = entry => {
  const head =
    entry.kind === "expression"
      ? `[expression ${entry.ref}] “${entry.title ?? entry.ref}” · ${CHANGE_WORDS[entry.change]}` +
        (entry.weakness ? ` · weakness: ${WEAKNESS_NAMES[entry.weakness]}` : "") +
        (entry.confusedWith ? ` · confused with “${entry.confusedWith}”` : "")
      : entry.kind === "sound"
        ? `[sound ${entry.ref}] “${entry.sound}” · ${CHANGE_WORDS[entry.change]}`
        : `[habit ${entry.ref}] · ${CHANGE_WORDS[entry.change]}`
  return [
    `- ${head} · ${entry.noteZh}`,
    ...entry.evidence.map(item => `  - [${item.id}] ${item.day} ${item.text}`),
  ].join("\n")
}

export const summaryMessage = ({
  today,
  week,
  changed,
  saves,
  listened,
  practise,
  shadowing = NO_SHADOW,
  shadowingBefore = [] as ReturnType<typeof weekShadow>["before"],
  shadowCandidates = [] as string[],
}) =>
  [
    `Today is ${today} (${LEARNER_UTC}). Last week: Monday ${week.start} to Sunday ${week.end}.`,
    "",
    ...lines("changed", changed.map(changedLine)),
    "",
    ...lines(
      "saved_last_week",
      saves.map(row => `- ${row.key} “${row.display}” from 《${row.episode}》`),
    ),
    "",
    ...lines(
      "listened_last_week",
      listened.map(name => `- 《${name}》`),
    ),
    "",
    ...lines(
      "practise_next",
      practise.map(row => `- ${row.ref} “${row.title}” · ${WEAKNESS_NAMES[row.weakness] ?? row.weakness}`),
    ),
    "",
    ...shadowLines("shadowing", shadowing, {
      best: "best take of each line each day",
      max: WEEK_SHADOW_WORDS,
      canPractise: shadowCandidates,
    }),
    "",
    ...lines("shadowing_before", shadowingBefore.map(shadowBeforeLine)),
  ].join("\n")

const nextItemLine = item =>
  item.kind === "shadow"
    ? `- ${item.word} (shadowing)`
    : `- ${item.key} “${item.title}”` + (item.weakness ? ` (${WEAKNESS_NAMES[item.weakness] ?? item.weakness})` : "")

const missedLine = row =>
  `- ${row.key} “${row.display}”: ` +
  (row.answer
    ? `wrote ${quoted(row.answer)}` + (row.referenceZh ? `; it means ${quoted(row.referenceZh)}` : "")
    : row.kind === "listen"
      ? "did not catch it by ear"
      : "did not recall it")

const SOURCE_WORDS = {
  missed_review: "missed in review",
  wrong_practice: "missed in practice",
  shaky: "still learning (the profile says not mastered)",
  saved: "saved",
  asked: "asked the mentor about its line",
  explained: "had its line explained",
  still_shadowing: "still unclear after shadowing",
  learned: "learned",
  right_practice: "right in practice",
  fixed_shadowing: "fixed while shadowing",
}

const pickLine = name => item => {
  if (item.kind === "question")
    return `- ${item.id} · a question on ${quoted(item.line)} in 《${name(item.slug)}》: ${quoted(item.question)}`
  if (item.kind === "line") return `- ${item.id} · a line explained: ${quoted(item.line)} in 《${name(item.slug)}》`
  const what = item.kind === "word" ? `word “${item.title}”` : `${item.ref} “${item.title}”`
  const asked = item.questions?.length ? `; asked: ${item.questions.map(quoted).join(" ")}` : ""
  return `- ${item.id} · ${what} · ${item.sources.map(source => SOURCE_WORDS[source]).join(", ")}${asked}`
}

const NO_PICKS: ReturnType<typeof dayPicks> = { comeBack: [], gotIt: [], remember: [] }

export const dayMessage = ({ summary, episodeName, titles, profile, next, picks = NO_PICKS }) => {
  const name = slug => episodeName.get(slug) ?? slug
  const title = key => titles.get(key) ?? key
  const finished = new Set(summary.finished)
  const missed = summary.review.missedFirst
    .map(row => ({ ...row, key: senseKey(row.lemmaKey, row.senseNo) }))
    .filter(row => titles.has(row.key))
  return [
    `The day is ${summary.day} (${LEARNER_UTC}).`,
    "",
    ...lines("listened", [
      ...summary.listened.map(row => `- 《${name(row.slug)}》` + (finished.has(row.slug) ? ", finished that day" : "")),
      ...summary.finished
        .filter(slug => !summary.listened.some(row => row.slug === slug))
        .map(slug => `- 《${name(slug)}》 marked finished that day, no listening recorded`),
    ]),
    "",
    ...lines("missed_in_review", missed.map(missedLine)),
    "",
    ...lines(
      "learned",
      (summary.review.learnedKeys ?? []).filter(key => titles.has(key)).map(key => `- ${key} “${title(key)}”`),
    ),
    "",
    ...lines(
      "saved",
      summary.saved.map(
        row =>
          `- ${senseKey(row.lemmaKey, row.senseNo)} “${row.display}” from 《${name(row.slug)}》: ${quoted(row.sentenceText)}`,
      ),
    ),
    "",
    ...lines(
      "explained",
      summary.explained.map(row => `- 《${name(row.slug)}》 ${quoted(row.sentenceText)}`),
    ),
    "",
    ...lines(
      "asked",
      summary.asked.map(row => `- 《${name(row.slug)}》 ${quoted(row.sentenceText)}: ${quoted(row.question)}`),
    ),
    "",
    ...lines(
      "practice",
      (summary.practice.byKey ?? []).map(
        row => `- ${row.key} “${title(row.key)}”: ${row.right} right, ${row.wrong} wrong`,
      ),
    ),
    "",
    ...shadowLines("shadowed", summary.shadowed, { best: "best take of each line", max: DAY_SHADOW_WORDS }),
    "",
    ...profileLines(profile),
    "",
    ...lines("come_back_rows", picks.comeBack.map(pickLine(name))),
    "",
    ...lines("got_it_rows", picks.gotIt.map(pickLine(name))),
    "",
    ...lines("remember_rows", picks.remember.map(pickLine(name))),
    "",
    ...lines("list_missed", next.listMissed ? [nextItemLine(next.listMissed)] : []),
    "",
    ...lines("off_list_choices", next.listMissed ? [] : next.offChoices.map(nextItemLine)),
    "",
    ...lines("list_next", next.listNext ? [nextItemLine(next.listNext)] : []),
  ].join("\n")
}

const sourceLabel = sources =>
  sources
    .map((source, i) => {
      const name = DAY_SOURCES[source]
      return i === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1)
    })
    .join(" · ")

export const checkDay = (answer, { picks }) => {
  const problems: string[] = []
  const sections: Record<string, { text: string | null; rows: DayRow[] } | null> = {}
  const lost: string[] = []
  for (const [name, field] of Object.entries(DAY_SECTION_FIELDS)) {
    const raw = answer[field]
    const written = new Map()
    for (const row of Array.isArray(raw?.rows) ? raw.rows : []) {
      const id = nonEmpty(row?.id)
      if (!picks[name].some(item => item.id === id)) problems.push(`${field} ${id || "(no id)"}: not one of its rows`)
      else if (!written.has(id)) written.set(id, row)
    }
    const rows: DayRow[] = []
    const kept = new Map<string, { id: string; at: number; sources: string[] }>()
    const dropped = new Map<string, string>()
    for (const item of picks[name]) {
      const row = written.get(item.id)
      const zh = nonEmpty(row?.zh)
      const where = `${field} ${item.id}`
      const phrase = nonEmpty(row?.title)?.split(/\s+/).length <= TITLE_WORDS_MAX ? nonEmpty(row?.title) : ""
      const within = [item.line, item.question].filter(Boolean).map(text => text.toLowerCase())
      const title =
        item.title ??
        (phrase && within.some(text => text.includes(phrase.toLowerCase())) ? phrase : (item.keyTitle ?? null))
      const earlier = title && kept.get(title.toLowerCase())
      if (earlier) {
        if (zh) problems.push(`${where}: dropped (same title as ${earlier.id})`)
        if (item.answer && !rows[earlier.at].zh.includes(item.answer))
          problems.push(`${where}: folded into ${earlier.id}, which leaves out what was written, “${item.answer}”`)
        earlier.sources = [...new Set([...earlier.sources, ...item.sources])]
        rows[earlier.at].label = sourceLabel(earlier.sources)
        continue
      }
      const named = (title || phrase || "").toLowerCase()
      const first = named && dropped.get(named)
      if (first && !zh) {
        problems.push(`${where}: folded into ${first}, which was dropped`)
        if (!lost.includes(first)) lost.push(first)
        continue
      }
      const drop = (problem: string) => {
        problems.push(`${where}: ${problem}`)
        if (named && !dropped.has(named)) dropped.set(named, item.id)
      }
      if (!zh || PHONETIC.test(zh)) {
        drop(`${zh ? "carries phonetic symbols" : "not written"}, dropped`)
        continue
      }
      if (item.answer && !zh.includes(item.answer)) {
        drop(`dropped (leaves out what was written, “${item.answer}”)`)
        continue
      }
      if (!title) {
        drop("dropped (its title is not in the line or the question)")
        continue
      }
      kept.set(title.toLowerCase(), { id: item.id, at: rows.length, sources: item.sources })
      rows.push({ ref: item.ref ?? title, title, label: sourceLabel(item.sources), zh })
    }
    const text = nonEmpty(raw?.text_zh)
    if (text && PHONETIC.test(text)) problems.push(`${field} text_zh: carries phonetic symbols, left out`)
    sections[name] = rows.length
      ? {
          text: text && !PHONETIC.test(text) ? text : null,
          rows,
        }
      : null
  }
  const leadZh = nonEmpty(answer.lead_zh)
  if (leadZh && (PHONETIC.test(leadZh) || DIGITS.test(leadZh)))
    problems.push("lead_zh: carries a number or phonetic symbols, left out")
  const lead = leadZh && !PHONETIC.test(leadZh) && !DIGITS.test(leadZh) ? leadZh : null
  const plain = (field, value) => {
    if (!PHONETIC.test(value)) return value
    problems.push(`next ${field}: carries phonetic symbols, left out`)
    return ""
  }
  const next = {
    textZh: plain("text_zh", nonEmpty(answer.next?.text_zh)),
    offList: nonEmpty(answer.next?.off_list),
    rowZh: plain("row_zh", nonEmpty(answer.next?.row_zh)),
  }
  const rowable = Object.values(picks as Record<string, unknown[]>).some(items => items.length > 0)
  const failed = rowable && Object.values(sections).every(section => section === null) && !next.textZh
  return {
    lead,
    sections,
    next,
    problems,
    failed,
    retryNote: failed
      ? "An earlier answer to this message had no row that holds and no next step. Write one row for each id in <come_back_rows>, <got_it_rows> and <remember_rows>: no phonetic symbols, what they wrote quoted exactly when there is an answer, a title copied from the line or the question. Fill next too."
      : lost.length
        ? `An earlier answer to this message lost ${lost.join(", ")}: each covered later rows on the same phrase, whose zh was "", and broke a rule itself, so the phrase showed nowhere. Answer again with every rule kept, above all on those rows: no phonetic symbols, what they wrote quoted exactly when there is an answer, a title copied from the line or the question.`
        : null,
  }
}

const DIGITS = /[0-9０-９]/

const noteFits = note => !DIGITS.test(note) && !PHONETIC.test(note)

const checkShadowWords = (picks, candidates, problems) => {
  const byWord = new Map(candidates.map(candidate => [candidate.word, candidate]))
  const words: { word: string; noteZh: string }[] = []
  for (const pick of Array.isArray(picks) ? picks : []) {
    const word = nonEmpty(pick?.word).toLowerCase()
    const candidate = byWord.get(word)
    if (!candidate || words.some(chosen => chosen.word === word)) {
      problems.push(`shadow words: dropped ${pick?.word}`)
      continue
    }
    const note = nonEmpty(pick.note_zh)
    const fits = note !== "" && noteFits(note)
    if (note !== "" && !fits) problems.push(`shadow words: note for ${word} left out`)
    words.push({ word, noteZh: fits ? note : "" })
  }
  return words.slice(0, SHADOW_WORDS_MAX)
}

const NO_SHADOW_CHECK: { candidates: ReturnType<typeof shadowCandidates>; words: Set<string> } = {
  candidates: [],
  words: new Set(),
}

const CORRECTIVE = ["还是老问题", "又译回了", "你就把", "老错", "老表达"]
const SOURCE_LABELS = { review: "Right in review", practice: "Right in practice", shadowing: "Fixed while shadowing" }
const SOURCE_PREFIX = { review: "r:", practice: "p:", shadowing: "s:" }
const SECTION_FIELDS = {
  lead: "lead_zh",
  activity: "activity_zh",
  patterns: "patterns",
  progress: "progress",
  focus: "focus_zh",
}

const rowLabel = entry =>
  entry.kind === "sound"
    ? "Pronunciation"
    : entry.kind === "habit"
      ? "Learning habit"
      : (WEAKNESS_NAMES[entry.weakness] ?? null)

export const checkSummary = (answer, { changed, shadow = NO_SHADOW_CHECK }) => {
  const problems: string[] = []
  const sentence = (field, { digits = true } = {}) => {
    const value = nonEmpty(answer[field])
    if (!value) problems.push(`${field}: empty`)
    else if (!digits && DIGITS.test(value)) problems.push(`${field}: carries a number`)
    else if (PHONETIC.test(value)) problems.push(`${field}: carries phonetic symbols`)
    return value && (digits || !DIGITS.test(value)) && !PHONETIC.test(value) ? value : null
  }
  const byRef = new Map<string, ChangedEntry & { title?: string | null }>(
    changed.map(entry => [`${entry.kind}\u0000${entry.ref}`, entry]),
  )
  const rowsOf = (field, keep, fits) => {
    const raw = answer[field]
    const textZh = nonEmpty(raw?.text_zh)
    if (!textZh || PHONETIC.test(textZh)) {
      problems.push(`${field}: ${textZh ? "carries phonetic symbols" : "empty"}`)
      return null
    }
    const rows: SummaryRow[] = []
    for (const row of Array.isArray(raw.rows) ? raw.rows : []) {
      const entry = byRef.get(`${row.kind}\u0000${row.ref}`)
      const noteZh = nonEmpty(row.note_zh)
      const label = entry && noteZh && !PHONETIC.test(noteZh) ? keep(entry, row) : null
      if (!label || rows.some(kept => kept.kind === row.kind && kept.ref === row.ref)) {
        problems.push(`${field}: dropped ${row.kind} ${row.ref}`)
        continue
      }
      if (!fits(rows, entry)) {
        problems.push(`${field}: over the limit, dropped ${row.kind} ${row.ref}`)
        continue
      }
      rows.push({ kind: entry!.kind, ref: entry!.ref, title: entry!.title ?? null, label, noteZh })
    }
    return { textZh, rows }
  }

  const patterns = rowsOf(
    "patterns",
    entry => (entry.kind !== "expression" || (entry.problem && entry.change !== "better") ? rowLabel(entry) : null),
    (rows, entry) => rows.filter(kept => kept.kind === entry.kind).length < PATTERN_LIMITS[entry.kind],
  )
  const progress = rowsOf(
    "progress",
    (entry, row) =>
      entry.change === "better" && entry.evidence.some(item => item.id.startsWith(SOURCE_PREFIX[row.source] ?? "?"))
        ? SOURCE_LABELS[row.source]
        : null,
    rows => rows.length < PROGRESS_MAX,
  )
  const sections = {
    lead: sentence("lead_zh"),
    activity: sentence("activity_zh", { digits: false }),
    patterns,
    progress,
    focus: sentence("focus_zh"),
  }
  const written = [
    answer.lead_zh,
    answer.activity_zh,
    answer.patterns?.text_zh,
    ...(answer.patterns?.rows ?? []).map(row => row.note_zh),
    answer.progress?.text_zh,
    ...(answer.progress?.rows ?? []).map(row => row.note_zh),
    answer.focus_zh,
  ].join("\n")
  for (const phrase of CORRECTIVE) if (written.includes(phrase)) problems.push(`tone: “${phrase}”`)
  const failed = Object.keys(sections).filter(name => sections[name] === null)
  const retryNote = failed.length
    ? `Parts of an earlier answer to this message did not hold: ${failed.map(name => SECTION_FIELDS[name]).join(", ")}. ` +
      "Fill every field again, and in those: not empty, no phonetic symbols and nothing between slashes, no digits in activity_zh, rows only for entries in <changed> as the rules say."
    : null
  const shadowWords = checkShadowWords(answer.shadow_words, shadow.candidates, problems)
  const shadowNamed = [
    ...new Set<string>(
      (Array.isArray(answer.shadow_named) ? answer.shadow_named : []).map(word => nonEmpty(word).toLowerCase()),
    ),
  ]
    .filter(word => shadow.words.has(word))
    .slice(0, SHADOW_NAMED_MAX)
  return { sections, failed, retryNote, problems, shadowWords, shadowNamed }
}

export const shadowOverview = (checked, candidates) => {
  const words = checked.shadowWords.flatMap(({ word, noteZh }) => {
    const candidate = candidates.find(entry => entry.word === word)
    return candidate ? [{ word, noteZh, kind: candidate.kind, sound: candidate.sound, lines: candidate.lines }] : []
  })
  const noted = checked.summary === null ? [] : checked.shadowNamed
  return { words, named: [...new Set([...noted, ...words.map(entry => entry.word)])].slice(0, SHADOW_NAMED_MAX) }
}
