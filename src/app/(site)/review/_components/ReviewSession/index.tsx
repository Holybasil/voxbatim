"use client"

import { useQuery } from "@tanstack/react-query"
import { AnimatePresence, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"
import Link from "next/link"
import { useStore } from "zustand"

import { useEffect, useEffectEvent, useMemo, useState } from "react"

import { CENTERED_STATE } from "@/components/CenteredState"
import PageState, { PageStateContent } from "@/components/PageState"
import PausedState from "@/components/PausedState"
import { Button } from "@/components/ui/button"
import { PageSpinner } from "@/components/ui/page-spinner"
import { useMayBeSignedIn, useMe } from "@/hooks/use-me"
import { useWarm } from "@/hooks/use-warm"
import { pausedUntilOfError } from "@/lib/db-paused"
import { loadEpisodeAssets } from "@/lib/episode-assets"
import { type ReviewCard, reviewAnswer, reviewCard } from "@/lib/mentor-page-context"
import { SignedOut } from "@/lib/pull"
import { savedTarget } from "@/lib/records-grid"
import { recordsPath } from "@/lib/records-route"
import { useRecordsCalendar, useToday } from "@/lib/records-sync"
import { GRADE_LABELS, defaultGrade, isGrading } from "@/lib/review-grade"
import { maskedSentence } from "@/lib/review-screen"
import {
  type GradingStop,
  type Question,
  type SessionItem,
  currentItem,
  gradingStopOf,
  questionOf,
  reviewTodayOf,
} from "@/lib/review-session"
import {
  clearGradingTrouble,
  discardFailedWrites,
  draftSession,
  dropCurrent,
  flushWrites,
  holdCurrent,
  retryWrites,
  reviewStore,
  startReview,
  tryGradingAgain,
} from "@/lib/review-store"
import { localDay, todayQuery } from "@/lib/review-sync"
import { signInHref } from "@/lib/sign-in-href"
import { useNotices } from "@/stores/notices"
import { usePageContext } from "@/stores/page-context"

import NextSteps from "../NextSteps"
import QuestionCard from "../QuestionCard"
import SessionSummary from "../SessionSummary"
import TodayCounts from "../TodayCounts"

const TICK_MS = 15_000

const STOP_TEXT: Record<Exclude<GradingStop, "paused">, string> = {
  offline: "You’re offline",
  unreachable: "Couldn’t reach the server",
  "signed-out": "You’re signed out",
  credit: "The mentor is out of credit",
  busy: "The mentor is busy right now",
  "not-set-up": "The mentor isn’t set up yet",
  mentor: "The mentor can’t grade right now",
}

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true })

const SavedLink = () => {
  const today = useToday()
  const target = savedTarget(useRecordsCalendar(today).data, today)
  if (!target) return <>what you&rsquo;ve saved</>
  return (
    <Link href={recordsPath(target, "saved")} className="text-fg underline underline-offset-4">
      what you&rsquo;ve saved
    </Link>
  )
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="max-w-prose text-meta text-fg-muted">{children}</p>
)

const cardOnScreen = (day: string, item: SessionItem, question: Question): ReviewCard => {
  const graded = item.graded
  const answered =
    graded && isGrading(graded.feedback)
      ? reviewAnswer({
          answer: graded.answer,
          grade: GRADE_LABELS[defaultGrade(graded.feedback.rating, graded.textShown)],
          grading: graded.feedback,
        })
      : null
  return reviewCard({
    attemptId: item.attemptId,
    lemmaKey: item.card.lemmaKey,
    senseNo: item.card.senseNo,
    day,
    type: question.kind,
    expression: item.card.lemmaDisplay,
    sentence: question.sentence.text,
    sentenceZh: question.sentence.zh,
    masked: maskedSentence(
      {
        kind: question.kind,
        source: question.sentence.source,
        text: question.sentence.text,
        span: question.sentence.span,
      },
      item.card.forms,
    ),
    answered,
  })
}

const ReviewSession = () => {
  const [day] = useState(() => localDay(new Date()))
  const [now, setNow] = useState(() => Date.now())
  const stored = useStore(reviewStore, state => state.session)
  const writes = useStore(reviewStore, state => state.writes)
  const sending = useStore(reviewStore, state => state.sending)
  const conflict = useStore(reviewStore, state => state.conflict)
  const grading = useStore(reviewStore, state => state.grading)
  const idle = writes.length === 0 && !sending
  const go = useMayBeSignedIn()
  const plan = useQuery(todayQuery(day, idle && go))
  const ready = plan.data?.status === "ready" ? plan.data.plan : null
  const reduceMotion = useReducedMotion()
  const me = useMe()
  const mentor = me.status === "signed-in"
  const warm = useWarm()
  const storePaused = useNotices(state => state.paused)
  const writesPaused = writes.some(write => write.failure === "paused")

  useEffect(
    () => () => {
      usePageContext.getState().setReviewCard(null)
      usePageContext.getState().setReviewToday(null)
      clearGradingTrouble()
    },
    [],
  )

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const storedToday = stored !== null && stored.sessionId === day.sessionId
  const draft = useMemo(() => (ready && !storedToday ? draftSession(ready) : undefined), [ready, storedToday])
  const session = storedToday ? stored : (draft ?? stored)

  useEffect(() => {
    if (ready) startReview(ready, plan.dataUpdatedAt, draft)
  }, [ready, plan.dataUpdatedAt, draft])

  useEffect(() => {
    const flush = () => flushWrites()
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", flush)
    }
  }, [])

  const current = session && session.sessionId === day.sessionId ? currentItem(session, now) : null
  const question = current ? questionOf(current) : null
  const shownId = current?.attemptId ?? null
  const gradingStop = current ? gradingStopOf(grading) : null
  const stop: GradingStop | null = writesPaused ? "paused" : gradingStop

  const resume = useEffectEvent(() => {
    if (writesPaused) retryWrites()
    if (gradingStop === "paused") tryGradingAgain(shownId)
  })

  useEffect(() => {
    if (!storePaused) resume()
  }, [storePaused])

  useEffect(() => {
    if (shownId) holdCurrent(shownId)
  }, [shownId])

  const publishCard = useEffectEvent(() =>
    usePageContext
      .getState()
      .setReviewCard(
        session && current && question && !stop ? cardOnScreen(session.sessionId, current, question) : null,
      ),
  )

  useEffect(() => {
    publishCard()
  }, [shownId, stop])

  const todaySession = session && session.sessionId === day.sessionId ? session : null
  const planStatus = plan.data?.status ?? null
  const onScreen = current !== null && stop === null
  const stopped = stop !== null
  const reviewToday = useMemo(
    () => reviewTodayOf({ day: day.sessionId, session: todaySession, onScreen, stopped, plan: planStatus, writes }),
    [day.sessionId, todaySession, onScreen, stopped, planStatus, writes],
  )

  useEffect(() => {
    usePageContext.getState().setReviewToday(reviewToday)
  }, [reviewToday])

  useEffect(() => {
    if (!session || !current) return
    const next = session.queue.find(item => item !== current && item.sentence?.slug)
    if (next?.sentence?.slug) void loadEpisodeAssets(next.sentence.slug)
  }, [session, current])

  const planPaused = pausedUntilOfError(plan.error) !== null
  const planUnreachable = {
    line: "Couldn’t reach the server, so today’s review can’t be prepared.",
    sub: "Nothing is lost.",
    children: <Button onClick={() => void plan.refetch()}>Try again</Button>,
  }

  if (!session || session.sessionId !== day.sessionId) {
    if (plan.error instanceof SignedOut) {
      return (
        <div className="max-w-prose">
          <Note>
            Review works from what you&rsquo;ve saved, which lives on the server, so this page needs you signed in.
          </Note>
          <Button render={<a href={signInHref("/review")} />} className="mt-4">
            Sign in
          </Button>
        </div>
      )
    }
    if (plan.isError)
      return planPaused ? (
        <PausedState what="review is paused"></PausedState>
      ) : (
        <PageState voice={warm.voice} {...planUnreachable}></PageState>
      )
    if (plan.data?.status === "preparing") {
      return (
        <PageState
          voice={warm.voice}
          line={warm.line("reviewPreparing")}
          sub="They’ll appear here once they’re ready."
        ></PageState>
      )
    }
    return <PageSpinner placement="page"></PageSpinner>
  }

  const failed = writes.filter(write => write.failure !== null)
  const failedText = (tail: string) =>
    `${plural(failed.length, "answer")} couldn’t be saved${failed.some(write => write.failure === "signed-out") ? " because you’re signed out" : tail}.`
  const preparing = !plan.data && !current
  const halted =
    (stopped && question !== null && !current?.missing) || (writesPaused && !current) || (preparing && plan.isError)
  const empty = !current && !preparing && writes.length === 0 && session.doneToday === 0
  const nextSteps = <NextSteps mentor={mentor}></NextSteps>

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {failed.length > 0 && current && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card bg-danger/10 px-4 py-3">
          <p className="text-meta text-fg">{failedText(" yet")}</p>
          {!writesPaused && (
            <Button size="sm" onClick={retryWrites}>
              Retry
            </Button>
          )}
        </div>
      )}
      {conflict &&
        (plan.isError ? (
          !preparing &&
          (planPaused ? (
            <PausedState content what="review is paused"></PausedState>
          ) : (
            <PageStateContent voice={warm.voice} {...planUnreachable}></PageStateContent>
          ))
        ) : (
          <Note>A question changed on another device, so today&rsquo;s list is being prepared again.</Note>
        ))}

      <AnimatePresence mode="wait" initial={false}>
        <m.div
          key={current?.attemptId ?? (preparing ? "preparing" : "end")}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className={
            empty || halted ? `${CENTERED_STATE} pointer-events-none *:pointer-events-auto` : "flex flex-col gap-6"
          }
        >
          {current?.missing ? (
            <div className="flex flex-col gap-3 rounded-card bg-scrim/30 p-6 md:p-8">
              <p className="text-body font-medium text-fg">{current.card.lemmaDisplay}</p>
              <Note>
                This sentence isn&rsquo;t in the captions any more — the saved expression didn&rsquo;t follow a caption
                fix. It needs repairing with check-units.ts; review skips it for now.
              </Note>
              <Button className="self-start" onClick={() => dropCurrent(current.attemptId)}>
                Skip this question
              </Button>
            </div>
          ) : current && question ? (
            <>
              {stop === "paused" ? (
                <PausedState content what="review is paused"></PausedState>
              ) : stop ? (
                <PageStateContent
                  voice={warm.voice}
                  line={`${STOP_TEXT[stop]}, so review is paused.`}
                  sub={
                    <>
                      Go over <SavedLink></SavedLink> in the meantime.
                    </>
                  }
                >
                  <Button ref={focusOnMount} onClick={() => tryGradingAgain(current.attemptId)}>
                    Try again
                  </Button>
                </PageStateContent>
              ) : null}
              <QuestionCard
                sessionId={session.sessionId}
                item={current}
                question={question}
                hidden={stopped}
              ></QuestionCard>
            </>
          ) : writesPaused ? (
            <PausedState content what="review is paused"></PausedState>
          ) : preparing ? (
            plan.isError ? (
              planPaused ? (
                <PausedState content what="review is paused"></PausedState>
              ) : (
                <PageStateContent voice={warm.voice} {...planUnreachable}></PageStateContent>
              )
            ) : (
              <PageSpinner></PageSpinner>
            )
          ) : writes.length > 0 && failed.length === 0 ? (
            <Note>Saving your answers…</Note>
          ) : failed.length > 0 ? (
            <div className="flex flex-col gap-3">
              <p role="alert" className="max-w-prose text-meta text-fg-muted">
                {failedText(", so today isn’t done yet")}
              </p>
              <div className="flex gap-3">
                <Button onClick={retryWrites}>Retry</Button>
                <Button variant="text" onClick={discardFailedWrites}>
                  End without them
                </Button>
              </div>
            </div>
          ) : session.doneToday > 0 ? (
            <>
              <SessionSummary
                sessionId={session.sessionId}
                answered={session.doneToday}
                title="You’ve done all!"
                mentor={mentor}
                aside={<TodayCounts sessionId={session.sessionId}></TodayCounts>}
                after={nextSteps}
              ></SessionSummary>
            </>
          ) : (
            <>
              <PageStateContent voice={warm.voice} line={warm.line("reviewEmpty")}></PageStateContent>
              {nextSteps}
            </>
          )}
        </m.div>
      </AnimatePresence>
    </div>
  )
}

export default ReviewSession
