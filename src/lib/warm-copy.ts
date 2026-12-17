import type { MeState } from "./me"

export type Voice = "mentor" | "neutral"

type Pools = Record<Voice, readonly string[]>

const same = (...lines: string[]): Pools => ({ mentor: lines, neutral: lines })

export const WARM = {
  notesEmpty: {
    mentor: [
      "Save a line that stays with you as a note, and I’ll keep it here.",
      "When a line catches your ear, save it as a note. I’ll keep it here for you.",
      "Your notes will wait for you here.",
    ],
    neutral: ["Notes you save will wait for you here.", "When a line catches your ear, save it as a note."],
  },
  reviewEmpty: {
    mentor: [
      "You’re all caught up. I’ll bring expressions back just as they start to fade.",
      "Nothing is due today. I’ll have questions ready when it’s time.",
      "A free day from review. A good day to just listen.",
    ],
    neutral: ["You’re all caught up for today.", "Nothing is due today. A good day to just listen."],
  },
  reviewPreparing: {
    mentor: ["I’m still putting today’s questions together."],
    neutral: ["Today’s questions are still being prepared."],
  },
  todayOngoing: same("Today’s still going. Learn a little more?"),
  summaryPending: {
    mentor: ["I’m still reviewing your work for the summary."],
    neutral: ["The summary is still being written."],
  },
  markedEmptyDay: {
    mentor: [
      "A quiet day. Expressions you save will land here, and I’ll keep them.",
      "Nothing saved on this day. When an expression catches your ear, I’ll keep it here.",
    ],
    neutral: [
      "A quiet day. Expressions you save will land here.",
      "Nothing saved on this day. Expressions you save will land here.",
    ],
  },
  markedEmptyWeek: {
    mentor: [
      "A quiet week. Expressions you save will land here, and I’ll keep them.",
      "Nothing saved this week. When an expression catches your ear, I’ll keep it here.",
    ],
    neutral: [
      "A quiet week. Expressions you save will land here.",
      "Nothing saved this week. Expressions you save will land here.",
    ],
  },
  markedEmptyToday: {
    mentor: ["Nothing saved yet today. When an expression catches your ear, I’ll keep it here."],
    neutral: ["Nothing saved yet today. Expressions you save will land here."],
  },
  reviewedEmptyToday: {
    mentor: ["No review yet today. I’ll be here when you’re ready."],
    neutral: ["No review yet today."],
  },
  reviewedEmptyDay: {
    mentor: [
      "No review on this day. Rest is part of learning too.",
      "A day off from review. I’ll bring expressions back when they’re due.",
    ],
    neutral: ["No review on this day. Rest is part of learning too.", "A day off from review."],
  },
  reviewedEmptyWeek: {
    mentor: [
      "No review this week. Rest is part of learning too.",
      "A week off from review. I’ll bring expressions back when they’re due.",
    ],
    neutral: ["No review this week. Rest is part of learning too.", "A week off from review."],
  },
  noRecords: {
    mentor: ["Your record starts with your first episode. I’ll keep track from there."],
    neutral: ["Your record starts with your first episode."],
  },
  finishedEmpty: {
    mentor: ["Episodes you finish will collect here. I’ll keep the day you finished each one."],
    neutral: ["Episodes you finish will collect here."],
  },
  unfinishedEmpty: same("You’ve finished every episode here. Well done.", "All done here. That’s a lot of listening."),
} satisfies Record<string, Pools>

export type WarmKey = keyof typeof WARM

export const voiceOf = (me: MeState): Voice => (me.status === "signed-in" ? "mentor" : "neutral")

export const stringHash = (text: string) => {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash
}

export const pickLine = (lines: readonly string[], day: string) => lines[stringHash(day) % lines.length]

export const warmLine = (key: WarmKey, voice: Voice, day: string) => pickLine(WARM[key][voice], day)
