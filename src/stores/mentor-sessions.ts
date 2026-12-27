import { create } from "zustand"

import type { PractiseRow } from "@/lib/mentor-overview"
import type { FollowUps } from "@/lib/mentor-page-context"
import type { LessonExample, PublicQuestion } from "@/lib/practice-flow"
import type { ShadowPracticeState } from "@/lib/shadow-practice"

export interface LessonOpening {
  expression: string
  label: string | null
  noteZh: string
}

export interface PracticeItem {
  profileId: string
  label: string
}

export type PracticeEntry =
  | { kind: "intro"; id: string; whyZh: string | null; opening: LessonOpening | null; examples: LessonExample[] }
  | {
      kind: "question"
      id: string
      question: PublicQuestion
      result: { choice: number | null; answer: number | null; correct: boolean } | null
    }
  | { kind: "me"; id: string; text: string; asked?: boolean }
  | { kind: "mentor"; id: string; text: string; tone?: "alert"; asked?: boolean; stopped?: boolean }
  | { kind: "done"; id: string; next: PracticeItem[]; chosen: string | null }
  | {
      kind: "redirect"
      id: string
      text: string
      used: boolean
      item: string
      question: string | null
      asked: true
    }

export interface PracticeState {
  sessionId: string | null
  overviewId: string
  period: string
  rows: PractiseRow[]
  current: PracticeItem
  lessonId: string | null
  open: PublicQuestion | null
  finished: string[]
  entries: PracticeEntry[]
  busy: boolean
  ended: boolean
}

interface MentorSessions {
  practice: PracticeState | null
  shadow: ShadowPracticeState | null
  setShadow: (shadow: ShadowPracticeState | null) => void
  updateShadow: (change: (shadow: ShadowPracticeState) => ShadowPracticeState) => void
  followUps: Readonly<Record<string, FollowUps>>
  setPractice: (practice: PracticeState | null) => void
  updatePractice: (change: (practice: PracticeState) => Partial<PracticeState>) => void
  setFollowUps: (followUps: FollowUps) => void
  clearFollowUps: (scope?: string) => void
}

export const useMentorSessions = create<MentorSessions>(set => ({
  practice: null,
  shadow: null,
  setShadow: shadow => set({ shadow }),
  updateShadow: change => set(state => (state.shadow ? { shadow: change(state.shadow) } : {})),
  followUps: {},
  setPractice: practice => set({ practice }),
  updatePractice: change =>
    set(state => (state.practice ? { practice: { ...state.practice, ...change(state.practice) } } : {})),
  setFollowUps: followUps => set(state => ({ followUps: { ...state.followUps, [followUps.scope]: followUps } })),
  clearFollowUps: scope =>
    set(state => {
      if (scope === undefined) return { followUps: {} }
      return { followUps: Object.fromEntries(Object.entries(state.followUps).filter(([key]) => key !== scope)) }
    }),
}))
