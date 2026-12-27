import { queryOptions, skipToken, useQuery } from "@tanstack/react-query"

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

import { answerIdOf, isAnswering } from "./ask-phase"
import { type Asked, REREAD_FOR_MS, createAskTurns, mergeMessages } from "./ask-turns"
import { exchange } from "./mentor-exchange"
import { readListView } from "./mentor-list-view"
import type { PractiseRow } from "./mentor-overview"
import { type FromPractice, type PageRequest, hasLeftList, leftSince, pageToSend } from "./mentor-page-context"
import type { ChatMessage } from "./mentor-panel-prompts"
import { PANEL_KEY, invalidateOverview } from "./mentor-panel-sync"
import { type Place, placeOf, scopeOf } from "./mentor-scope"
import {
  type LessonExample,
  type PublicQuestion,
  draftPracticeReply,
  isAnswerAttempt,
  nextItems,
  rowLabel,
} from "./practice-flow"
import { getQueryClient } from "./query-client"
import { invalidateRecords } from "./records-sync"
import { localDay } from "./review-sync"
import { MAX_STOPPED_LENGTH, draftReply } from "./sentence-analysis"
import { createShadowKept } from "./shadow-kept"
import { type PractiseWord, choose, startShadow } from "./shadow-practice"
import { newId } from "./units-store"

const PRACTICE_ENDPOINT = "/api/mentor/practice"
const CHAT_ENDPOINT = "/api/mentor/chat"
const CHAT_STOP_ENDPOINT = "/api/mentor/chat/stop"
const RETURN_TO_CHAT_MS = 1500

export const MAIN_KEY = [...PANEL_KEY, "main"] as const

export const chatKey = (scope: string) => [...MAIN_KEY, scope] as const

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
    ended: false,
  })
  useMentorPanel.getState().setView({ kind: "practice" })
  try {
    const payload = (await exchange(PRACTICE_ENDPOINT, {
      action: "start",
      overviewId: input.overviewId,
      profileId: input.row.profileId,
    })) as ItemPayload
    if (!live(token)) {
      exchange(PRACTICE_ENDPOINT, { action: "end", sessionId: payload.sessionId }).catch(() => undefined)
      return
    }
    applyItem(token, payload)
  } catch {
    settle(token, [mentorLine("I couldn’t open this one just now. Go back and try again.", "alert")])
  }
}

const answer = async (token: number, input: { choice: number | null; text: string | null }) => {
  const practice = sessions().practice
  if (!practice?.sessionId || !practice.open || practiceBusy(practice)) return false
  practiceAsks.clear(practice.sessionId)
  const question = practice.open
  const shown =
    input.choice !== null && question.type !== "cloze" ? (question.options[input.choice] ?? "") : (input.text ?? "")
  sessions().updatePractice(current => ({
    busy: true,
    entries: [...current.entries, { kind: "me", id: entryId(), text: shown }],
  }))
  let payload: AnswerPayload
  try {
    payload = (await exchange(PRACTICE_ENDPOINT, {
      action: "answer",
      sessionId: practice.sessionId,
      lessonId: question.lessonId,
      questionId: question.id,
      answer: input,
    })) as AnswerPayload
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

interface PracticeAsk extends Asked {
  token: number
  sessionId: string
  item: string
  lessonId: string | null
  questionId: string | null
  open: string | null
}

const isChatMessage = (value: unknown): value is ChatMessage => {
  if (typeof value !== "object" || value === null) return false
  const message = value as Record<string, unknown>
  return (
    typeof message.id === "string" &&
    (message.role === "user" || message.role === "mentor") &&
    typeof message.text === "string"
  )
}

const askedEntry = (request: PracticeAsk, message: ChatMessage): PracticeEntry => {
  const { id, text } = message
  if (message.role === "user") return { kind: "me", id, text, asked: true }
  if (!message.outOfScope) return { kind: "mentor", id, text, asked: true, stopped: message.stopped }
  return {
    kind: "redirect",
    id,
    text: request.question,
    used: false,
    item: request.item,
    question: request.open,
    asked: true,
  }
}

export const practiceAsks = createAskTurns<PracticeAsk, ChatMessage>({
  keyOf: request => request.sessionId,
  ask: ({ id, sessionId, item, lessonId, questionId, question }, listening) =>
    exchange(
      PRACTICE_ENDPOINT,
      { action: "ask", id, sessionId, item, lessonId, questionId, text: question },
      listening,
    ),
  stop: ({ id, sessionId }, text, signal) =>
    exchange(CHAT_STOP_ENDPOINT, { id, sessionId, text: text.slice(0, MAX_STOPPED_LENGTH) }, { signal }),
  draft: draftPracticeReply,
  isMessage: isChatMessage,
  put: (request, messages) => append(request.token, ...messages.map(message => askedEntry(request, message))),
  drop: () => {},
  read: null,
  staysFailed: () => true,
})

const askInPractice = (token: number, text: string) => {
  const practice = sessions().practice
  if (!practice?.sessionId || practice.ended) return false
  void practiceAsks.send({
    id: newId(),
    question: text,
    token,
    sessionId: practice.sessionId,
    item: practice.current.label,
    lessonId: practice.lessonId,
    questionId: practice.open?.id ?? null,
    open: practice.open ? practiceQuestionText(practice.open) : null,
  })
  return true
}

const practiceBusy = (practice: PracticeState) =>
  practice.busy || (practice.sessionId !== null && isAnswering(practiceAsks.turnAt(practice.sessionId)))

export const sendInPractice = (text: string) => {
  const practice = sessions().practice
  if (!practice || practiceBusy(practice)) return false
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
  if (!practice?.sessionId || practiceBusy(practice)) return
  practiceAsks.clear(practice.sessionId)
  const previous = { current: practice.current, lessonId: practice.lessonId }
  markEntry(doneId, entry => (entry.kind === "done" ? { ...entry, chosen: item.profileId } : entry))
  sessions().updatePractice(() => ({ busy: true, current: item, lessonId: null, open: null }))
  try {
    const payload = (await exchange(PRACTICE_ENDPOINT, {
      action: "item",
      sessionId: practice.sessionId,
      overviewId: practice.overviewId,
      profileId: item.profileId,
    })) as ItemPayload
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
  practiceAsks.clear(practice.sessionId)
  exchange(PRACTICE_ENDPOINT, { action: "end", sessionId: practice.sessionId }).catch(() => undefined)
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

interface ChatAsk extends Asked {
  scope: string
  place: Place
  visit: number
  page: PageRequest | null
  fromPractice: FromPractice | null
  openedAt: number
  answered: boolean
  day: { dayStart: string; dayEnd: string }
}

const herePage = () => {
  const pathname = window.location.pathname
  const state = usePageContext.getState()
  const place = placeOf(pathname, state.review, state.reviewToday?.day ?? null)
  const scope = scopeOf(place)
  return { place, scope, visit: state.visit, page: pageToSend(state.captured, scope, pathname, state, readListView()) }
}

const followUpsFor = () => ({
  openedAt: useMentorPanel.getState().openedAt,
  answered: usePageContext.getState().review?.answered != null,
})

const dayBounds = () => {
  const day = localDay(new Date())
  return { dayStart: day.dayStart, dayEnd: day.dayEnd }
}

const readChat = async (place: Place, day: ChatAsk["day"]) => {
  const { messages } = (await exchange(CHAT_ENDPOINT, { action: "read", place, ...day })) as { messages: ChatMessage[] }
  return messages.filter(message => !chatAsks.isWithdrawn(message.id))
}

const changeChat = (scope: string, change: (held?: ChatMessage[]) => ChatMessage[] | undefined) => {
  const client = getQueryClient()
  const queryKey = chatKey(scope)
  void client.cancelQueries({ queryKey })
  client.setQueryData<ChatMessage[]>(queryKey, change)
  void client.invalidateQueries({ queryKey })
}

export const chatAsks = createAskTurns<ChatAsk, ChatMessage>({
  keyOf: request => request.scope,
  ask: ({ id, question, place, page, fromPractice, day }, listening) =>
    exchange(CHAT_ENDPOINT, { action: "send", id, text: question, place, page, fromPractice, ...day }, listening),
  stop: ({ id, place, day }, text, signal) =>
    exchange(CHAT_STOP_ENDPOINT, { id, place, ...day, text: text.slice(0, MAX_STOPPED_LENGTH) }, { signal }),
  draft: draftReply,
  isMessage: isChatMessage,
  put: ({ id, scope, openedAt, answered }, messages) => {
    changeChat(scope, (held = []) => mergeMessages(held, messages))
    const questions = messages.find(message => message.id === answerIdOf(id))?.followUps
    if (questions) sessions().setFollowUps({ scope, openedAt, answered, questions })
  },
  drop: ({ id, scope }) => changeChat(scope, held => held?.filter(message => message.id !== id)),
  read: ({ place, day }) => readChat(place, day),
  reload: ({ scope }) => void getQueryClient().resetQueries({ queryKey: chatKey(scope) }),
  renew: request => {
    const here = request.place.kind === "episode" ? null : herePage()
    return { ...request, ...followUpsFor(), page: here?.scope === request.scope ? here.page : request.page }
  },
  staysFailed: () => true,
})

usePageContext.subscribe((state, before) => {
  if (state.visit === before.visit) return
  for (const scope of ["channels", "notes"]) if (chatAsks.turnAt(scope)?.phase === "failed") chatAsks.clear(scope)
})

const chatAsk = (id: string, question: string, fromPractice: FromPractice | null): ChatAsk => {
  return { id, question, ...herePage(), fromPractice, ...followUpsFor(), day: dayBounds() }
}

export const askMentor = (text: string, fromPractice: FromPractice | null = null) => {
  const request = chatAsk(newId(), text, fromPractice)
  if (isAnswering(chatAsks.turnAt(request.scope))) return false
  const panel = useMentorPanel.getState()
  sessions().clearFollowUps(request.scope)
  panel.setGoalSaved(false)
  panel.setView({ kind: "main" })
  void chatAsks.send(request)
  return true
}

const waitForAnswer = (scope: string, question: ChatMessage) => {
  const request = chatAsk(question.id, question.text, null)
  if (request.scope === scope) chatAsks.adopt(request, Date.parse(question.createdAt))
}

const showFollowUps = (scope: string, messages: ChatMessage[]) => {
  const answer = messages.at(-1)
  const question = messages.at(-2)
  if (!answer?.followUps || !question || answer.id !== answerIdOf(question.id)) return
  if (Date.now() - Date.parse(question.createdAt) >= REREAD_FOR_MS) return
  sessions().setFollowUps({ scope, ...followUpsFor(), questions: answer.followUps })
}

export const useRetryPlace = (scope: string) => {
  const failed = chatAsks.useTurn(scope)?.phase === "failed" ? chatAsks.requestAt(scope) : null
  const left = usePageContext(state => leftSince(failed?.page ?? null, state))
  const elsewhere = usePageContext(state => hasLeftList(failed, state.visit))
  return { leftSince: left, elsewhere }
}

export const useScopedChat = (place: Place, scope: string, enabled: boolean) =>
  useQuery(
    queryOptions({
      queryKey: chatKey(scope),
      queryFn: enabled
        ? async ({ signal }) => {
            const firstRead = !getQueryClient().getQueryData(chatKey(scope)) && !chatAsks.turnAt(scope)
            const messages = await readChat(place, dayBounds())
            const last = messages.at(-1)
            if (signal.aborted) return messages
            if (last?.role === "user") waitForAnswer(scope, last)
            else if (firstRead) showFollowUps(scope, messages)
            else chatAsks.settle(scope, messages)
            return messages
          }
        : skipToken,
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: 1,
    }),
  )
