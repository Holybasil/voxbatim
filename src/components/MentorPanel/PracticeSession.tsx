"use client"

import clsx from "clsx"
import { Check, CirclePause, CirclePlay, Dumbbell, Loader2, X } from "lucide-react"

import { useEffect, useEffectEvent } from "react"

import { StoppedNote } from "@/components/AskTail"
import MeBubble from "@/components/MeBubble"
import { renderParts } from "@/components/caption-parts"
import { Button } from "@/components/ui/button"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { type SentencePlayer, loadSentence, useSentencePlayer } from "@/hooks/use-sentence-playback"
import { type AskTurn, drawnTurn } from "@/lib/ask-phase"
import { timedCaption } from "@/lib/caption-words"
import { formatPeriod } from "@/lib/mentor-overview"
import type { FromPractice } from "@/lib/mentor-page-context"
import { answerChoice, chooseNext, enough, practiceAsks } from "@/lib/mentor-session-sync"
import { type LessonExample, type PublicQuestion } from "@/lib/practice-flow"
import { type PracticeEntry, useMentorSessions } from "@/stores/mentor-sessions"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import { spanIndex } from "../../../shared/review.ts"
import { Answer, PendingAsk } from "./Lines"
import MentorLine from "./MentorLine"

type Playback = Pick<SentencePlayer, "playingId" | "isPaused" | "loadingId" | "elapsedMs" | "offsets" | "toggle">

const Example = ({ example, id, player }: { example: LessonExample; id: string; player: Playback }) => {
  const owns = player.playingId === id
  const playing = owns && !player.isPaused
  const loading = player.loadingId === id
  const timed =
    owns && player.elapsedMs !== null ? timedCaption(example.sentence, player.offsets, player.elapsedMs) : null
  return (
    <div className="flex items-start">
      <Button
        variant="icon"
        size="sm"
        aria-label={`${playing ? "Pause" : loading ? "Loading" : "Play"} “${example.sentence}”`}
        onClick={() => player.toggle(id, () => loadSentence(example.slug, example.sentence))}
      >
        {loading ? (
          <Loader2 aria-hidden="true" className="animate-spin"></Loader2>
        ) : playing ? (
          <CirclePause aria-hidden="true"></CirclePause>
        ) : (
          <CirclePlay aria-hidden="true"></CirclePlay>
        )}
      </Button>
      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1.5">
        <p className={clsx("text-body", owns ? "text-fg" : "text-fg-soft")}>
          {timed ? renderParts(timed) : example.sentence}
        </p>
        {example.noteZh && (
          <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
            {example.noteZh}
          </p>
        )}
      </div>
    </div>
  )
}

const Marked = ({ sentence, span }: { sentence: string; span: string }) => {
  const at = spanIndex(sentence, span)
  if (at === -1) return <>“{sentence}”</>
  return (
    <>
      “{sentence.slice(0, at)}
      <span className="font-medium text-fg">{span}</span>
      {sentence.slice(at + span.length)}”
    </>
  )
}

const ResultChip = ({ label, state }: { label: string; state: "right" | "wrong" | "other" }) => (
  <span
    className={
      state === "other"
        ? "inline-flex h-8 items-center rounded-full bg-fg/5 px-3 text-meta text-fg-muted"
        : "inline-flex h-8 items-center gap-1 rounded-full bg-fg/10 px-3 text-meta text-fg"
    }
  >
    {state === "right" && <Check aria-label="Right answer" className="size-4"></Check>}
    {state === "wrong" && <X aria-label="Your answer" className="size-4"></X>}
    {label}
  </span>
)

const Question = ({
  question,
  result,
  open,
}: {
  question: PublicQuestion
  result: Extract<PracticeEntry, { kind: "question" }>["result"]
  open: boolean
}) => {
  if (question.type === "cloze") {
    return (
      <MentorLine>
        <p>
          Fill in: “{question.before}
          <span className="text-fg-muted">______</span>
          {question.after}”
          {question.hintZh && (
            <span lang={LEARNER_LANGUAGE} className="text-fg-muted">
              {" "}
              {/^[（(]|[）)]$/.test(question.hintZh) ? question.hintZh : `（${question.hintZh}）`}
            </span>
          )}
        </p>
      </MentorLine>
    )
  }
  return (
    <MentorLine>
      {question.type !== "meaning" ? (
        <>
          <p>
            “{question.before}
            <span className="text-fg-muted">______</span>
            {question.after}”
          </p>
          <p className="text-meta text-fg-muted">Which one fits here?</p>
        </>
      ) : (
        <>
          <p>
            <Marked sentence={question.sentence} span={question.span}></Marked>
          </p>
          <p className="text-meta text-fg-muted">
            What does <span className="text-fg-soft">{question.span}</span> mean here?
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2" lang={question.type === "meaning" ? LEARNER_LANGUAGE : undefined}>
        {question.options.map((option, index) =>
          result ? (
            <ResultChip
              key={option}
              label={option}
              state={index === result.answer ? "right" : index === result.choice ? "wrong" : "other"}
            ></ResultChip>
          ) : (
            <Button
              key={option}
              variant="secondary"
              size="sm"
              aria-disabled={!open || undefined}
              onClick={() => {
                if (open) void answerChoice(index)
              }}
            >
              {option}
            </Button>
          ),
        )}
      </div>
    </MentorLine>
  )
}

type AskInChat = (redirectId: string, text: string, fromPractice: FromPractice) => void

const Entry = ({
  entry,
  openId,
  latest,
  player,
  onAskInChat,
}: {
  entry: PracticeEntry
  openId: string | null
  latest: boolean
  player: Playback
  onAskInChat: AskInChat
}) => {
  switch (entry.kind) {
    case "intro":
      return (
        <MentorLine>
          {entry.opening && (
            <>
              <p>
                <span className="font-medium">{entry.opening.expression}</span>
                {entry.opening.label && <span className="text-fg-muted"> · {entry.opening.label}</span>}
              </p>
              <p lang={LEARNER_LANGUAGE}>{entry.opening.noteZh}</p>
            </>
          )}
          {entry.whyZh && (
            <p lang={LEARNER_LANGUAGE} className="whitespace-pre-line">
              {entry.whyZh}
            </p>
          )}
          {entry.examples.map((example, index) => (
            <Example
              key={`${example.slug}-${example.sentence}`}
              id={`${entry.id}-${index}`}
              example={example}
              player={player}
            ></Example>
          ))}
        </MentorLine>
      )
    case "question":
      return <Question question={entry.question} result={entry.result} open={openId === entry.id}></Question>
    case "me":
      return <MeBubble text={entry.text} latest={latest}></MeBubble>
    case "mentor":
      return (
        <MentorLine role={entry.tone}>
          <Answer text={entry.text} latest={latest}></Answer>
          {entry.stopped && <StoppedNote></StoppedNote>}
        </MentorLine>
      )
    case "done":
      return (
        <MentorLine>
          <p>Done with this one. Keep going?</p>
          {entry.chosen === null && (
            <div className="flex flex-wrap gap-2">
              {entry.next.map(item => (
                <Button
                  key={item.profileId}
                  variant="secondary"
                  size="sm"
                  className="max-w-full min-w-0"
                  onClick={() => void chooseNext(entry.id, item)}
                >
                  <Dumbbell aria-hidden="true" className="size-4"></Dumbbell>
                  <span className="min-w-0 truncate">{item.label}</span>
                </Button>
              ))}
              <Button variant="secondary" size="sm" onClick={() => enough(entry.id)}>
                That’s enough
              </Button>
            </div>
          )}
        </MentorLine>
      )
    case "redirect":
      return (
        <MentorLine>
          <p>That’s outside this practice. Ask it in the chat?</p>
          {!entry.used && (
            <Button
              size="sm"
              className="self-start"
              onClick={() => onAskInChat(entry.id, entry.text, { item: entry.item, question: entry.question })}
            >
              Ask in chat
            </Button>
          )}
        </MentorLine>
      )
  }
}

const PracticeSession = ({
  turn,
  onAskInChat,
  onEnd,
}: {
  turn: AskTurn | null
  onAskInChat: AskInChat
  onEnd: () => void
}) => {
  const practice = useMentorSessions(state => state.practice)
  const { audioRef, playingId, isPaused, loadingId, elapsedMs, offsets, error, toggle } = useSentencePlayer()
  const player: Playback = { playingId, isPaused, loadingId, elapsedMs, offsets, toggle }
  const entries = practice?.entries ?? []
  const drawn = drawnTurn(turn, entries)
  const latestAsked = drawn ? -1 : entries.findLastIndex(entry => entry.kind === "me" && entry.asked)
  const drillEnd = entries.findLast(entry => !("asked" in entry && entry.asked))?.id
  const scrollToEnd = useEffectEvent(onEnd)

  useEffect(() => scrollToEnd(), [drillEnd])

  if (!practice) return null
  const openEntry = practice.open
    ? practice.entries.findLast(
        entry =>
          entry.kind === "question" &&
          entry.question.id === practice.open?.id &&
          entry.question.lessonId === practice.open.lessonId,
      )
    : undefined

  return (
    <div className="flex flex-col gap-6 wide:pt-12">
      <audio ref={audioRef} preload="none"></audio>
      <p className="text-center text-label text-fg-muted">{formatPeriod(practice.period)}</p>
      {entries.map((entry, index) => (
        <Entry
          key={entry.id}
          entry={entry}
          openId={openEntry?.id ?? null}
          latest={latestAsked >= 0 && (index === latestAsked || index === latestAsked + 1)}
          player={player}
          onAskInChat={onAskInChat}
        ></Entry>
      ))}
      {drawn && practice.sessionId && (
        <PendingAsk turn={drawn} onRetry={() => void practiceAsks.retry(practice.sessionId!)}></PendingAsk>
      )}
      {practice.busy && entries.length === 0 && (
        <MentorLine>
          <ThinkingDots label="The mentor is thinking"></ThinkingDots>
        </MentorLine>
      )}
      {error && <p className="text-meta text-fg-muted">{error}</p>}
    </div>
  )
}

export default PracticeSession
