import { type Sql, db } from "@/lib/db"
import { loadEpisodeNames } from "@/lib/episode-names"
import { loadLibrary } from "@/lib/library-files"
import { readConfusableLinks } from "@/lib/link-db"
import { HISTORY_TURNS, chargeModelCall } from "@/lib/mentor-db"
import { readListening, readNoteCounts, readNotesById, readNotesListening } from "@/lib/mentor-list-db"
import {
  channelPage,
  channelsPage,
  episodeNotesPage,
  episodesPage,
  homePage,
  listContent,
  notesPage,
} from "@/lib/mentor-list-page"
import { answerInChat } from "@/lib/mentor-model"
import {
  type ConfusableGroup,
  type HiddenAnswer,
  type PageContent,
  type PageRequest,
  type PlainPage,
  type ReviewToday,
  cleanFollowUps,
  episodeWindow,
  hiddenAnswersOf,
  pageSummary,
  periodGroups,
  periodLemmas,
  unansweredOf,
  withoutAnswers,
} from "@/lib/mentor-page-context"
import { type ChatMessage, basedOnLabels, parseChatRequest, reviewOnPage } from "@/lib/mentor-panel-prompts"
import { recordsPage } from "@/lib/mentor-records-page"
import { REVIEW_RECORD_ID, readsDay, todaysReview } from "@/lib/mentor-review-today"
import { historySince, scopeOf, scopeSessionId } from "@/lib/mentor-scope"
import {
  type ChatContext,
  deleteChat,
  ensureScopeSession,
  insertChat,
  readChat,
  readChatContext,
} from "@/lib/mentor-session-db"
import { streamResponse } from "@/lib/mentor-stream"
import type { RecordsTarget } from "@/lib/records"
import { readRecordsDay, readRecordsWeek, readSavedIn } from "@/lib/records-db"
import { failure, requireUser } from "@/lib/require-user"
import { readAnsweredLemmas, readDay, readToday } from "@/lib/review-db"
import { refuseNotSetUp } from "@/lib/set-up"

import { LEARNER_ZONE } from "../../../../../shared/day.ts"

export const runtime = "nodejs"
export const maxDuration = 60

const episodeContent = async (page: Extract<PageRequest, { kind: "episode" }>): Promise<PageContent | null> => {
  let library: Awaited<ReturnType<typeof loadLibrary>>
  try {
    library = await loadLibrary()
  } catch (error) {
    console.error("mentor chat captions:", error)
    return null
  }
  const lines = library.linesOf(page.slug)
  if (!lines) {
    console.error("mentor chat captions: no captions for", page.slug)
    return null
  }
  const window = episodeWindow(lines, page, text => library.translationOf(page.slug, text))
  const episode = library.episodeName(page.slug)
  return window && episode
    ? { kind: "episode", episode, lines: window, ...(page.count ? { scrolled: true } : {}) }
    : null
}

type NameOf = (slug: string) => string

interface RecordsContent {
  content: PageContent | null
  lemmas: ReadonlySet<string>
}

const readPeriod = async (sql: Sql, userId: string, target: RecordsTarget) => {
  if (target.kind === "day") {
    const day = await readRecordsDay(sql, userId, LEARNER_ZONE, target.day)
    return {
      review: day.review,
      saved: day.saved,
      page: (nameOf: NameOf, groups: ConfusableGroup[]) => recordsPage({ target, day }, nameOf, groups),
    }
  }
  const week = await readRecordsWeek(sql, userId, LEARNER_ZONE, target.start)
  const saved = await readSavedIn(sql, userId, LEARNER_ZONE, { start: week.start, end: week.end })
  return {
    review: week.review,
    saved,
    page: (nameOf: NameOf, groups: ConfusableGroup[]) => recordsPage({ target, week, saved }, nameOf, groups),
  }
}

const recordsContent = async (
  sql: Sql,
  userId: string,
  page: Extract<PageRequest, { kind: "records" }>,
): Promise<RecordsContent> => {
  try {
    const [library, confusable, read] = await Promise.all([
      loadLibrary(),
      readConfusableLinks(sql, userId),
      readPeriod(sql, userId, page.target),
    ])
    const period = periodLemmas({
      reviewed: [...read.review.fresh, ...read.review.reviewed],
      saved: read.saved.map(row => row.lemmaKey),
    })
    const records = read.page(
      slug => library.episodeName(slug) ?? slug,
      periodGroups(confusable.links, confusable.saved, period),
    )
    return { content: { kind: "records", records }, lemmas: new Set(period.keys()) }
  } catch (error) {
    console.error("mentor chat records:", error)
    return { content: null, lemmas: new Set() }
  }
}

const listPageContent = (sql: Sql, userId: string, page: PageRequest & { kind: PlainPage }) =>
  listContent(page.kind, async () => {
    if (page.kind === "home") {
      const [library, listening] = await Promise.all([loadLibrary(), readListening(sql, userId, null)])
      return homePage(library.episodes, listening)
    }
    if (!("list" in page)) return null
    const library = await loadLibrary()
    switch (page.kind) {
      case "episodes":
        return episodesPage(page, library.episodes, await readListening(sql, userId, page.list.keys))
      case "channels":
        return channelsPage(page, library.episodes)
      case "channel":
        return channelPage(page, library.episodes, await readListening(sql, userId, page.list.keys))
      case "notes": {
        const [counts, listening] = await Promise.all([
          readNoteCounts(sql, userId, page.list.keys),
          readNotesListening(sql, userId, page.list.keys),
        ])
        return notesPage(page, counts, library.episodes, listening)
      }
      case "episode-notes": {
        const [notes, counts, listening] = await Promise.all([
          readNotesById(sql, userId, page.list.keys),
          readNoteCounts(sql, userId, [page.slug]),
          readNotesListening(sql, userId, [page.slug]),
        ])
        return episodeNotesPage(page, notes, counts[0]?.count ?? 0, library.episodes, listening)
      }
    }
  })

const pageContent = async (sql: Sql, userId: string, page: PageRequest | null): Promise<PageContent | null> => {
  if (!page || page.kind === "records") return null
  if (page.kind === "episode") return episodeContent(page)
  if (page.kind === "review") return page
  return listPageContent(sql, userId, page)
}

const unansweredToday = async (sql: Sql, userId: string, day: { sessionId: string; dayStart: Date; dayEnd: Date }) => {
  try {
    const [plan, answered] = await Promise.all([
      readToday(sql, userId, day),
      readAnsweredLemmas(sql, userId, day.sessionId),
    ])
    return unansweredOf(plan, answered)
  } catch (error) {
    console.error("mentor chat unanswered:", error)
    return []
  }
}

const reviewContent = async (
  sql: Sql,
  userId: string,
  today: ReviewToday | undefined,
  hidden: readonly HiddenAnswer[],
) => {
  if (!today) return null
  if (!readsDay(today)) return todaysReview({ today, detail: null, summary: null, hidden })
  try {
    const day = await readDay(sql, userId, today.day)
    return todaysReview({ today, detail: day.detail, summary: day.summary, hidden })
  } catch (error) {
    console.error("mentor chat review:", error)
    return todaysReview({ today, detail: null, summary: null, hidden })
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const { userId } = auth

  const input = parseChatRequest(await request.json().catch(() => null))
  if (!input) return failure("unusable payload", 400)
  const sql = db()
  const sessionId = scopeSessionId(userId, scopeOf(input.place))
  const since = historySince(input.dayStart)

  if (input.action === "read") {
    try {
      return Response.json({ messages: await readChat(sql, userId, sessionId, since) })
    } catch (error) {
      console.error("mentor chat storage:", error)
      return failure("storage unavailable", 503)
    }
  }

  const notSetUp = refuseNotSetUp("mentor")
  if (notSetUp) return notSetUp

  let context: ChatContext
  let history: ChatMessage[]
  let page: PageContent | null
  let review: Awaited<ReturnType<typeof reviewContent>>
  let question: ChatMessage
  try {
    if (!(await chargeModelCall(sql, userId))) return failure("fuse", 429)
    await ensureScopeSession(sql, userId, sessionId)
    const records = input.page?.kind === "records" ? await recordsContent(sql, userId, input.page) : null
    const { place } = input
    const hidden =
      place.kind === "review"
        ? hiddenAnswersOf(
            input.page?.kind === "review" ? input.page : { kind: "review", card: null },
            await unansweredToday(sql, userId, {
              sessionId: place.day,
              dayStart: input.dayStart,
              dayEnd: input.dayEnd,
            }),
          )
        : []
    const episodeNames = await loadEpisodeNames()
    ;[history, context, page, review] = await Promise.all([
      readChat(sql, userId, sessionId, since, HISTORY_TURNS).then(rows => withoutAnswers(rows, hidden)),
      readChatContext(sql, userId, input.text, input, episodeNames, hidden, records?.lemmas ?? null),
      records ? records.content : pageContent(sql, userId, input.page),
      reviewContent(sql, userId, input.page?.kind === "review" ? input.page.today : undefined, hidden),
    ])
    question = await insertChat(sql, {
      userId,
      sessionId,
      role: "user",
      body: page ? { text: input.text, page: pageSummary(page) } : { text: input.text },
    })
  } catch (error) {
    console.error("mentor chat storage:", error)
    return failure("storage unavailable", 503)
  }

  return streamResponse(async send => {
    let reply: Awaited<ReturnType<typeof answerInChat>>
    try {
      reply = await answerInChat(
        {
          goal: context.goal,
          profile: context.profile,
          saved: context.saved,
          practice: context.practice,
          review: reviewOnPage(input.place, review?.record ?? null),
          shadowing: context.shadowing,
          history: history.map(message => ({ role: message.role, text: message.text, page: message.page })),
          page,
          fromPractice: input.fromPractice,
          message: input.text,
        },
        { sql, userId },
      )
    } catch (error) {
      console.error("mentor chat model:", error)
      await deleteChat(sql, userId, question.id).catch(() => {})
      send({ type: "error", failure: "model" })
      return
    }

    try {
      const answer = await insertChat(sql, {
        userId,
        sessionId,
        role: "mentor",
        body: {
          text: reply.value.answer_zh,
          basedOn: basedOnLabels(
            reply.value.based_on,
            review?.label ? new Map([...context.labels, [REVIEW_RECORD_ID, review.label]]) : context.labels,
          ),
        },
      })
      send({
        type: "done",
        payload: { messages: [question, answer], followUps: cleanFollowUps(reply.value.follow_ups) },
      })
    } catch (error) {
      console.error("mentor chat storage:", error)
      await deleteChat(sql, userId, question.id).catch(() => {})
      send({ type: "error", failure: "storage" })
    }
  })
}
