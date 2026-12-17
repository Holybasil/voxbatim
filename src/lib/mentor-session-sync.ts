import {
  type Mutation,
  queryOptions,
  skipToken,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { useCallback } from "react"

import { createWordAudioCache, releaseWordAudio } from "@/hooks/use-word-audio"
import { useMentorPanel } from "@/stores/mentor-panel"
import {
  type LessonOpening,
  type PracticeEntry,
  type PracticeItem,
  type PracticeState,
  useMentorSessions,
} from "@/stores/mentor-sessions"
import { usePageContext } from "@/stores/page-context"

import { readListView } from "./mentor-list-view"
import type { PractiseRow } from "./mentor-overview"
import { type FromPractice, type PageRequest, cleanFollowUps, pageToSend } from "./mentor-page-context"
import type { ChatMessage } from "./mentor-panel-prompts"
import { PANEL_KEY, invalidateOverview } from "./mentor-panel-sync"
import { type Place, placeOf, scopeOf } from "./mentor-scope"
import { type MentorFailure, failureOf, post } from "./mentor-sync"
import { MENTOR_NOT_SET_UP } from "./not-set-up"
import { type LessonExample, type PublicQuestion, isAnswerAttempt, nextItems, rowLabel } from "./practice-flow"
import { invalidateRecords } from "./records-sync"
import { localDay } from "./review-sync"
import { createShadowKept } from "./shadow-kept"
import { type PractiseWord, choose, startShadow } from "./shadow-practice"

const PRACTICE_ENDPOINT = "/api/mentor/practice"
const CHAT_ENDPOINT = "/api/mentor/chat"
const DRAFT_KEY = "mentor-panel"
const RETURN_TO_CHAT_MS = 1500

export const MAIN_KEY = [...PANEL_KEY, "main"] as const
const SEND_KEY = ["mentor-send"] as const

export const chatKey = (scope: string) => [...MAIN_KEY, scope] as const

export const USED_UP = "The mentor has done all it can for today."
export const FAILED = "Hmm, that didn’t work."

const NOTICES: Partial<Record<MentorFailure, string>> = { fuse: USED_UP, "not-set-up": MENTOR_NOT_SET_UP }

const noticeOf = (error: unknown) => NOTICES[failureOf(error)] ?? null

interface ItemPayload {
  sessionId: string
  lesson: { id: string; whyZh: string | null; opening: LessonOpening | null; examples: LessonExample[] } | null
  question: PublicQuestion | null
}

interface AnswerPayload {
  correct: boolean
  choice: number | null
  answer: number | null
  replyZh: string | null
  question: PublicQuestion | null
}

let generation = 0

const entryId = () => crypto.randomUUID()

const sessions = () => useMentorSessions.getState()

const live = (token: number) => token === generation && sessions().practice !== null

const append = (token: number, ...entries: PracticeEntry[]) => {
  if (!live(token)) return
  sessions().updatePractice(practice => ({ entries: [...practice.entries, ...entries] }))
}

const doneEntry = (practice: PracticeState): PracticeEntry => ({
  kind: "done",
  id: entryId(),
  next: nextItems(practice.rows, practice.current.profileId, new Set(practice.finished)).map(row => ({
    profileId: row.profileId,
    label: rowLabel(row),
  })),
  chosen: null,
})

const finishItem = (token: number) => {
  if (!live(token)) return
  invalidateRecords()
  invalidateOverview()
  sessions().updatePractice(practice => {
    const finished = [...new Set([...practice.finished, practice.current.profileId])]
    return {
      open: null,
      finished,
      busy: false,
      entries: [...practice.entries, doneEntry({ ...practice, finished })],
    }
  })
}

const showQuestion = (token: number, question: PublicQuestion) => {
  if (!live(token)) return
  sessions().updatePractice(practice => ({
    open: question,
    lessonId: question.lessonId,
    busy: false,
    entries: [...practice.entries, { kind: "question", id: entryId(), question, result: null }],
  }))
}

const applyItem = (token: number, payload: ItemPayload) => {
  if (!live(token)) return
  sessions().updatePractice(() => ({ sessionId: payload.sessionId, lessonId: payload.lesson?.id ?? null }))
  if (payload.lesson && (payload.lesson.whyZh || payload.lesson.opening)) {
    append(token, {
      kind: "intro",
      id: entryId(),
      whyZh: payload.lesson.whyZh,
      opening: payload.lesson.opening ?? null,
      examples: payload.lesson.examples,
    })
  }
  if (payload.question) showQuestion(token, payload.question)
  else finishItem(token)
}

const mentorLine = (text: string, tone?: "alert"): PracticeEntry => ({ kind: "mentor", id: entryId(), text, tone })

const settle = (token: number, entries: PracticeEntry[] = []) => {
  if (!live(token)) return
  sessions().updatePractice(practice => ({
    busy: false,
    thinking: false,
    entries: [...practice.entries, ...entries],
  }))
}

export const startPractice = async (input: {
  overviewId: string
  period: string
  rows: PractiseRow[]
  row: PractiseRow
}) => {
  endOpenSession()
  const token = ++generation
  sessions().setPractice({
    sessionId: null,
    overviewId: input.overviewId,
    period: input.period,
    rows: input.rows,
    current: { profileId: input.row.profileId, label: rowLabel(input.row) },
    lessonId: null,
    open: null,
    finished: [],
    entries: [],
    busy: true,
    thinking: false,
    ended: false,
  })
  useMentorPanel.getState().setView({ kind: "practice" })
  try {
    const payload = (await post(
      PRACTICE_ENDPOINT,
      { action: "start", overviewId: input.overviewId, profileId: input.row.profileId },
      DRAFT_KEY,
    )) as ItemPayload
    if (!live(token)) {
      post(PRACTICE_ENDPOINT, { action: "end", sessionId: payload.sessionId }, DRAFT_KEY).catch(() => undefined)
      return
    }
    applyItem(token, payload)
  } catch {
    settle(token, [mentorLine("I couldn’t open this one just now. Go back and try again.", "alert")])
  }
}

const answer = async (token: number, input: { choice: number | null; text: string | null }) => {
  const practice = sessions().practice
  if (!practice?.sessionId || !practice.open || practice.busy) return false
  const question = practice.open
  const shown =
    input.choice !== null && question.type !== "cloze" ? (question.options[input.choice] ?? "") : (input.text ?? "")
  sessions().updatePractice(current => ({
    busy: true,
    entries: [...current.entries, { kind: "me", id: entryId(), text: shown }],
  }))
  let payload: AnswerPayload
  try {
    payload = (await post(
      PRACTICE_ENDPOINT,
      {
        action: "answer",
        sessionId: practice.sessionId,
        lessonId: question.lessonId,
        questionId: question.id,
        answer: input,
      },
      DRAFT_KEY,
    )) as AnswerPayload
  } catch {
    settle(token, [mentorLine("Couldn’t check that. Try again.", "alert")])
    return true
  }
  if (!live(token)) return true
  sessions().updatePractice(current => ({
    open: null,
    entries: current.entries.map(entry =>
      entry.kind === "question" && entry.question.id === question.id && entry.question.lessonId === question.lessonId
        ? { ...entry, result: { choice: payload.choice, answer: payload.answer, correct: payload.correct } }
        : entry,
    ),
  }))
  append(token, mentorLine(payload.correct ? "Right!" : (payload.replyZh ?? "Not quite.")))
  if (payload.question) showQuestion(token, payload.question)
  else finishItem(token)
  return true
}

export const startPracticeFromRecords = (input: {
  overviewId: string
  period: string
  rows: PractiseRow[]
  row: PractiseRow
}) => {
  useMentorPanel.getState().setOpen(true)
  void startPractice(input)
}

export const answerChoice = (choice: number) => answer(generation, { choice, text: null })

const practiceQuestionText = (question: PublicQuestion) =>
  question.type === "meaning" ? question.sentence : `${question.before}___${question.after}`

const askInPractice = async (token: number, text: string) => {
  const practice = sessions().practice
  if (!practice?.sessionId || practice.busy || practice.ended) return false
  sessions().updatePractice(current => ({
    busy: true,
    thinking: true,
    entries: [...current.entries, { kind: "me", id: entryId(), text }],
  }))
  try {
    const payload = (await post(
      PRACTICE_ENDPOINT,
      {
        action: "ask",
        sessionId: practice.sessionId,
        item: practice.current.label,
        lessonId: practice.lessonId,
        questionId: practice.open?.id ?? null,
        text,
      },
      DRAFT_KEY,
    )) as { reply: string; outOfScope: boolean }
    settle(token, [
      payload.outOfScope
        ? {
            kind: "redirect",
            id: entryId(),
            text,
            used: false,
            item: practice.current.label,
            question: practice.open ? practiceQuestionText(practice.open) : null,
          }
        : mentorLine(payload.reply || FAILED),
    ])
  } catch (error) {
    const notice = noticeOf(error)
    settle(token, [notice ? mentorLine(notice) : mentorLine(FAILED, "alert")])
  }
  return true
}

export const sendInPractice = (text: string) => {
  const practice = sessions().practice
  if (!practice || practice.busy) return false
  if (practice.open && isAnswerAttempt(text, practice.open)) return answer(generation, { choice: null, text })
  return askInPractice(generation, text)
}

const markEntry = (id: string, change: (entry: PracticeEntry) => PracticeEntry) =>
  sessions().updatePractice(practice => ({
    entries: practice.entries.map(entry => (entry.id === id ? change(entry) : entry)),
  }))

export const chooseNext = async (doneId: string, item: PracticeItem) => {
  const token = generation
  const practice = sessions().practice
  if (!practice?.sessionId || practice.busy) return
  const previous = { current: practice.current, lessonId: practice.lessonId }
  markEntry(doneId, entry => (entry.kind === "done" ? { ...entry, chosen: item.profileId } : entry))
  sessions().updatePractice(() => ({ busy: true, current: item, lessonId: null, open: null }))
  try {
    const payload = (await post(
      PRACTICE_ENDPOINT,
      { action: "item", sessionId: practice.sessionId, overviewId: practice.overviewId, profileId: item.profileId },
      DRAFT_KEY,
    )) as ItemPayload
    applyItem(token, payload)
  } catch {
    if (!live(token)) return
    markEntry(doneId, entry => (entry.kind === "done" ? { ...entry, chosen: null } : entry))
    sessions().updatePractice(() => previous)
    settle(token, [mentorLine("I couldn’t open that one just now.", "alert")])
  }
}

const endOpenSession = () => {
  const practice = sessions().practice
  if (!practice?.sessionId || practice.ended) return
  post(PRACTICE_ENDPOINT, { action: "end", sessionId: practice.sessionId }, DRAFT_KEY).catch(() => undefined)
}

export const leavePractice = () => {
  endOpenSession()
  generation++
  sessions().setPractice(null)
  useMentorPanel.getState().setView({ kind: "main" })
}

export const enough = (doneId: string) => {
  const token = generation
  markEntry(doneId, entry => (entry.kind === "done" ? { ...entry, chosen: "enough" } : entry))
  append(token, mentorLine("Nice work today."))
  endOpenSession()
  sessions().updatePractice(() => ({ ended: true }))
  window.setTimeout(() => {
    if (live(token)) leavePractice()
  }, RETURN_TO_CHAT_MS)
}

export const shadowKept = createShadowKept()
export const shadowWords = createWordAudioCache()

const releaseShadow = () => {
  shadowKept.clear().forEach(url => URL.revokeObjectURL(url))
  releaseWordAudio(shadowWords)
}

export const startShadowPractice = (input: {
  overviewId: string
  week: string
  words: PractiseWord[]
  word: string
}) => {
  useMentorPanel.getState().setOpen(true)
  endOpenSession()
  generation++
  sessions().setPractice(null)
  const current = sessions().shadow
  if (current && current.overviewId === input.overviewId && !current.ended) {
    if (current.word !== input.word) sessions().setShadow(choose(current, input.word))
  } else {
    releaseShadow()
    sessions().setShadow(startShadow(input))
  }
  useMentorPanel.getState().setView({ kind: "shadow" })
}

export const leaveShadow = () => useMentorPanel.getState().setView({ kind: "main" })

export const chooseShadowWord = (word: string) => sessions().updateShadow(shadow => choose(shadow, word))

export const enoughShadow = () => {
  sessions().updateShadow(shadow => ({ ...shadow, ended: true }))
  window.setTimeout(() => {
    if (!sessions().shadow?.ended) return
    sessions().setShadow(null)
    releaseShadow()
    if (useMentorPanel.getState().view.kind === "shadow") leaveShadow()
  }, RETURN_TO_CHAT_MS)
}

export const leavePracticeToAsk = (redirectId: string) => {
  markEntry(redirectId, entry => (entry.kind === "redirect" ? { ...entry, used: true } : entry))
  endOpenSession()
  generation++
  sessions().setPractice(null)
}

interface ChatPayload {
  messages: ChatMessage[]
  followUps?: unknown
}

export interface SendVariables {
  text: string
  scope: string
  place: Place
  page: PageRequest | null
  fromPractice: FromPractice | null
  known: string[] | null
  openedAt: number
  answered: boolean
}

const dayBounds = () => {
  const day = localDay(new Date())
  return { dayStart: day.dayStart, dayEnd: day.dayEnd }
}

export const useScopedChat = (place: Place, scope: string, enabled: boolean) =>
  useQuery(
    queryOptions({
      queryKey: chatKey(scope),
      queryFn: enabled
        ? async () =>
            ((await post(CHAT_ENDPOINT, { action: "read", place, ...dayBounds() }, DRAFT_KEY)) as ChatPayload).messages
        : skipToken,
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: 1,
    }),
  )

const variablesOf = (mutation: Mutation<unknown, Error, unknown, unknown>) =>
  mutation.state.variables as SendVariables | undefined

const inScope = (scope: string) => (mutation: Mutation<unknown, Error, unknown, unknown>) =>
  variablesOf(mutation)?.scope === scope

export interface SendState {
  status: "pending" | "error" | "success" | "idle"
  text: string
  known: string[] | null
  notice: string | null
}

export const useLastSend = (scope: string): SendState | null =>
  useMutationState({
    filters: { mutationKey: SEND_KEY, predicate: inScope(scope) },
    select: mutation => ({
      status: mutation.state.status,
      text: variablesOf(mutation)?.text ?? "",
      known: variablesOf(mutation)?.known ?? null,
      notice: noticeOf(mutation.state.error),
      submittedAt: mutation.state.submittedAt,
    }),
  }).reduce<(SendState & { submittedAt: number }) | null>(
    (last, state) => (last === null || state.submittedAt >= last.submittedAt ? state : last),
    null,
  )

export const useAskMentor = () => {
  const client = useQueryClient()
  const send = useMutation({
    mutationKey: SEND_KEY,
    networkMode: "always",
    mutationFn: async (variables: SendVariables) =>
      (await post(
        CHAT_ENDPOINT,
        {
          action: "send",
          text: variables.text,
          place: variables.place,
          page: variables.page,
          fromPractice: variables.fromPractice,
          ...dayBounds(),
        },
        DRAFT_KEY,
      )) as ChatPayload,
    onMutate: async variables => {
      await client.cancelQueries({ queryKey: chatKey(variables.scope) })
    },
    onSuccess: (payload, variables) => {
      client.setQueryData<ChatMessage[]>(chatKey(variables.scope), old => {
        const shown = new Set((old ?? []).map(message => message.id))
        return [...(old ?? []), ...payload.messages.filter(message => !shown.has(message.id))]
      })
      sessions().setFollowUps({
        scope: variables.scope,
        openedAt: variables.openedAt,
        answered: variables.answered,
        questions: cleanFollowUps(payload.followUps),
      })
    },
    onSettled: (_payload, _error, variables) => {
      void client.invalidateQueries({ queryKey: chatKey(variables.scope) })
    },
  })
  const { mutate } = send

  return useCallback(
    (text: string, fromPractice: FromPractice | null = null) => {
      const pathname = window.location.pathname
      const pageContext = usePageContext.getState()
      const place = placeOf(pathname, pageContext.review, pageContext.reviewToday?.day ?? null)
      const scope = scopeOf(place)
      const busy = client
        .getMutationCache()
        .findAll({ mutationKey: SEND_KEY, status: "pending", predicate: inScope(scope) })
      if (busy.length > 0) return false
      const panel = useMentorPanel.getState()
      sessions().clearFollowUps(scope)
      panel.setGoalSaved(false)
      panel.setView({ kind: "main" })
      mutate({
        text,
        scope,
        place,
        page: pageToSend(pageContext.captured, scope, pathname, pageContext, readListView()),
        fromPractice,
        known: client.getQueryData<ChatMessage[]>(chatKey(scope))?.map(message => message.id) ?? null,
        openedAt: panel.openedAt,
        answered: pageContext.review?.answered != null,
      })
      return true
    },
    [client, mutate],
  )
}
