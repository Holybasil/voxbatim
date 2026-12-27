"use client"

import { useMutation } from "@tanstack/react-query"
import { CircleAlert, CircleCheck, CirclePause, CirclePlay, CircleX, LoaderCircle, type LucideIcon } from "lucide-react"

import { type ReactNode, useEffect, useId, useRef, useState } from "react"

import EpisodeLink from "@/components/EpisodeLink"
import Section from "@/components/MentorDialog/Section"
import { SAVED_MARK } from "@/components/caption-parts"
import { Button } from "@/components/ui/button"
import { Segmented } from "@/components/ui/segmented"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { dismissKeyboardAfterSend, typesWithoutTapping } from "@/hooks/use-send-tap"
import { loadSentence, useSentencePlayer } from "@/hooks/use-sentence-playback"
import { type BlankOutcome, gradeCloze } from "@/lib/cloze"
import { sentenceHref } from "@/lib/episode-intent"
import type { ReviewGrade } from "@/lib/fsrs-card"
import { MentorError, type MentorFailure, failureOf } from "@/lib/mentor-exchange"
import { reviewAnswer } from "@/lib/mentor-page-context"
import { useDraft } from "@/lib/mentor-sync"
import { MENTOR_NOT_SET_UP } from "@/lib/not-set-up"
import { parsePartialJson } from "@/lib/partial-json"
import { GRADE_LABELS, type Grading, defaultGrade, draftGrading, isGrading } from "@/lib/review-grade"
import { splitAtSpan } from "@/lib/review-screen"
import type { Question, SessionItem } from "@/lib/review-session"
import { clearGradingTrouble, dropCurrent, finishItem, fuseTripped, gradeFailed, skipItem } from "@/lib/review-store"
import { gradeDraftKey, requestGrade } from "@/lib/review-sync"
import type { GradeBy } from "@/lib/review-types"
import { cn } from "@/lib/utils"
import { checkNetwork } from "@/stores/notices"
import { usePageContext } from "@/stores/page-context"

import { LEARNER_LANGUAGE } from "../../../../../../shared/language.ts"
import { clozeParts } from "../../../../../../shared/review.ts"
import ReviewCount from "../ReviewCount"

const GRADES: { value: ReviewGrade; label: string }[] = ([1, 2, 3, 4] as const).map(value => ({
  value,
  label: GRADE_LABELS[value],
}))

const OUTCOME: Record<BlankOutcome, { label: string; Icon: LucideIcon; tone: string }> = {
  exact: { label: "Correct", Icon: CircleCheck, tone: "text-success" },
  spelling: { label: "Misspelt", Icon: CircleAlert, tone: "text-caution" },
  form: { label: "Wrong form", Icon: CircleAlert, tone: "text-caution" },
  wrong: { label: "Incorrect", Icon: CircleX, tone: "text-danger" },
}

const FAILURE_TEXT: Record<Exclude<MentorFailure, "fuse" | "not-set-up" | "changed">, string> = {
  "signed-out": "You’re signed out, so the mentor can’t grade this.",
  model: "The mentor couldn’t grade this answer.",
  storage: "The grade couldn’t be stored.",
  paused: "Saving is paused, so this answer can’t be graded.",
  unreachable: "Couldn’t reach the server to grade this.",
  "no-analysis": "This question changed on another device.",
}

const gradeLabel = (grade: ReviewGrade) => GRADE_LABELS[grade]

const Sentence = ({ text, span, mode }: { text: string; span: string; mode: "masked" | "marked" | "plain" }) => {
  const split = mode === "plain" ? null : splitAtSpan(text, span)
  if (!split) return <p className="text-sentence text-fg-soft">{text}</p>
  return (
    <p className="text-sentence text-fg-soft">
      {split.before}
      {mode === "masked" ? (
        <span
          role="img"
          aria-label="hidden stretch"
          className="mx-1 inline-block h-[0.9em] w-24 translate-y-[0.1em] rounded-mark bg-fg/15"
        ></span>
      ) : (
        <mark className={cn(SAVED_MARK, "text-fg")}>{split.span}</mark>
      )}
      {split.after}
    </p>
  )
}

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true })

const Panel = ({ children, result = false }: { children: ReactNode; result?: boolean }) => (
  <div
    ref={result ? focusOnMount : undefined}
    tabIndex={result ? -1 : undefined}
    aria-live={result ? "polite" : undefined}
    className="mt-6 flex flex-col gap-4 border-t border-fg/10 pt-6 outline-hidden"
  >
    {children}
  </div>
)

const GradeAndNext = ({
  attemptId,
  base,
  textShown,
  by,
  onNext,
}: {
  attemptId: string
  base: 1 | 2 | 3
  textShown: boolean
  by: Exclude<GradeBy, "user">
  onNext: (grade: ReviewGrade, gradeBy: GradeBy) => void
}) => {
  const suggested = defaultGrade(base, textShown)
  const [chosen, setChosen] = useState<ReviewGrade | null>(null)
  const grade = chosen ?? suggested
  const choose = (next: ReviewGrade) => {
    setChosen(next)
    usePageContext.getState().setReviewGrade(attemptId, gradeLabel(next))
  }
  return (
    <>
      <Segmented label="Grade" options={GRADES} value={grade} onChange={choose} className="self-start"></Segmented>
      <div className="flex justify-end">
        <Button size="lg" onClick={() => onNext(grade, chosen === null || chosen === suggested ? by : "user")}>
          Next
        </Button>
      </div>
    </>
  )
}

const GradingView = ({ grading }: { grading: Pick<Grading, "issues" | "comment_zh" | "better_zh"> }) => (
  <>
    {grading.comment_zh && (
      <p lang={LEARNER_LANGUAGE} className="text-body text-fg">
        {grading.comment_zh}
      </p>
    )}
    {grading.issues.length > 0 && (
      <ul lang={LEARNER_LANGUAGE} className="flex flex-col gap-2">
        {grading.issues.map((issue, index) => (
          <li key={index} className="text-body text-fg-muted">
            <span className="text-fg-soft">“{issue.where}”</span> {issue.why_zh}
          </li>
        ))}
      </ul>
    )}
    {grading.better_zh && (
      <Section title="Better">
        <p lang={LEARNER_LANGUAGE} className="text-body text-fg">
          {grading.better_zh}
        </p>
      </Section>
    )}
  </>
)

const PlayButton = ({
  item,
  question,
  onPlay,
  corner,
}: {
  item: SessionItem
  question: Question
  onPlay: () => void
  corner: ReactNode
}) => {
  const { audioRef, playingId, isPaused, loadingId, error, toggle } = useSentencePlayer()
  const slug = question.sentence.slug
  const playing = playingId === item.attemptId && !isPaused
  const loading = loadingId === item.attemptId
  if (slug === null) return <div className="flex">{corner}</div>
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-11 shrink-0 items-center">
        <Button
          variant="icon"
          size="sm"
          aria-label={playing ? "Pause" : "Play the sentence"}
          onClick={() => {
            if (!playing && !loading) onPlay()
            toggle(item.attemptId, () => loadSentence(slug, question.sentence.text))
          }}
        >
          {loading ? (
            <LoaderCircle className="size-6 animate-spin"></LoaderCircle>
          ) : playing ? (
            <CirclePause className="size-6"></CirclePause>
          ) : (
            <CirclePlay className="size-6"></CirclePlay>
          )}
        </Button>
      </div>
      {error && (
        <div className="flex min-w-0 flex-col gap-2 self-center text-meta">
          <p role="alert" className="text-fg-muted">
            {error}
          </p>
          <Button variant="text" size="inline" className="self-start" onClick={() => dropCurrent(item.attemptId)}>
            Skip this question
          </Button>
        </div>
      )}
      {corner}
      <audio ref={audioRef} preload="none"></audio>
    </div>
  )
}

const Source = ({ question }: { question: Question }) => {
  const { sentence } = question
  if (!sentence.slug) return null
  return (
    <p className="text-meta text-fg-muted">
      From{" "}
      <EpisodeLink href={sentenceHref(sentence.slug, sentence.text)} className="text-fg underline underline-offset-4">
        {sentence.episodeName ?? sentence.slug}
      </EpisodeLink>
    </p>
  )
}

const Translation = ({ question }: { question: Question }) => {
  const { zh } = question.sentence
  if (!zh) return <Source question={question}></Source>
  return (
    <Section title="Translation">
      <p lang={LEARNER_LANGUAGE} className="text-body text-fg-soft">
        {zh}
      </p>
      <Source question={question}></Source>
    </Section>
  )
}

const TranslateQuestion = ({
  sessionId,
  item,
  question,
  corner,
  hidden,
}: {
  sessionId: string
  item: SessionItem
  question: Question
  corner: ReactNode
  hidden: boolean
}) => {
  const stored = item.graded && isGrading(item.graded.feedback) ? item.graded.feedback : null
  const [text, setText] = useState(item.graded?.answer ?? "")
  const answerField = useRef<HTMLTextAreaElement | null>(null)
  const [shown, setShown] = useState(item.graded?.textShown ?? false)
  const [replays, setReplays] = useState(item.graded?.replays ?? 0)
  const generated = question.sentence.source === "generated"
  const promptId = useId()

  const grade = useMutation({
    networkMode: "always",
    mutationFn: () => requestGrade(sessionId, item, question, { text: text.trim(), textShown: shown, replays }),
    onError: error => {
      const failure = failureOf(error)
      if (failure === "fuse" || failure === "not-set-up") fuseTripped()
    },
  })
  const draft = useDraft(gradeDraftKey(item.attemptId))
  const grading = grade.data ?? stored
  const streaming = grade.isPending ? draftGrading(parsePartialJson(draft)) : null
  const streamedText =
    streaming !== null && (streaming.comment_zh !== "" || streaming.issues.length > 0 || streaming.better_zh !== "")
  const answering = !grading && !grade.isPending
  const failure = grade.isError ? failureOf(grade.error) : null
  const wasHidden = useRef(hidden)
  useEffect(() => {
    if (wasHidden.current && !hidden && answering) answerField.current?.focus({ preventScroll: true })
    wasHidden.current = hidden
  }, [hidden, answering])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const submit = () =>
    grade.mutate(undefined, {
      onSuccess: grading => {
        clearGradingTrouble()
        usePageContext
          .getState()
          .setReviewAnswer(
            item.attemptId,
            reviewAnswer({ answer: text, grade: gradeLabel(defaultGrade(grading.rating, shown)), grading }),
          )
      },
      onError: async error => {
        const failure = failureOf(error)
        if (failure === "fuse" || failure === "not-set-up") return
        const online = failure !== "unreachable" || (navigator.onLine && (await checkNetwork()))
        if (!mounted.current) return
        const known = error instanceof MentorError ? error : null
        gradeFailed(
          item.attemptId,
          { failure, online, threw: known?.threw ?? false, cause: known?.modelCause ?? null },
          submit,
        )
      },
    })
  const check = () => {
    if (text.trim() === "" || !answering) return
    submit()
    dismissKeyboardAfterSend(answerField.current)
  }

  return (
    <>
      {generated ? (
        <div className="flex items-start gap-2">
          <p className="flex min-h-11 min-w-0 items-center text-body font-medium text-fg">{item.card.lemmaDisplay}</p>
          {corner}
        </div>
      ) : (
        <PlayButton
          item={item}
          question={question}
          onPlay={() => setReplays(count => count + 1)}
          corner={corner}
        ></PlayButton>
      )}
      <div className="mt-4">
        <Sentence
          text={question.sentence.text}
          span={question.sentence.span}
          mode={generated || shown || grading ? "marked" : "masked"}
        ></Sentence>
      </div>
      {!generated && !shown && !grading && (
        <p className="mt-2 text-meta">
          <Button
            variant="text"
            size="inline"
            onClick={() => {
              setShown(true)
              usePageContext.getState().setReviewRevealed(item.attemptId)
            }}
          >
            Show it
          </Button>
        </p>
      )}
      <div className="mt-6 flex flex-col gap-2">
        <p id={promptId} className="text-meta text-fg-muted">
          {generated ? "What does the marked part mean here?" : "What does the hidden part mean here?"}
        </p>
        <textarea
          ref={answerField}
          rows={2}
          value={text}
          aria-labelledby={promptId}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              check()
            }
          }}
          className="rounded-row bg-fg/5 p-3 text-body text-fg outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
        ></textarea>
      </div>
      {answering && !failure && (
        <div className="mt-4 flex justify-end">
          <Button size="lg" disabled={text.trim() === ""} onClick={check}>
            Check
          </Button>
        </div>
      )}
      {failure && (
        <Panel>
          <p role="alert" className="text-meta text-fg-muted">
            {failure === "not-set-up"
              ? MENTOR_NOT_SET_UP
              : failure === "fuse" || failure === "changed"
                ? "The mentor has done all it can for today, so the rest of today’s questions are fill-in-the-blank."
                : FAILURE_TEXT[failure]}{" "}
            Your answer is kept.
          </p>
          {failure !== "fuse" && failure !== "not-set-up" && (
            <div className="flex gap-3">
              {failure !== "paused" && (
                <Button size="sm" onClick={submit}>
                  Retry
                </Button>
              )}
              <Button
                variant={failure === "paused" ? "primary" : "text"}
                size="sm"
                onClick={() => skipItem(item.attemptId)}
              >
                Skip for now
              </Button>
            </div>
          )}
        </Panel>
      )}
      {streaming && (
        <Panel>
          {streamedText ? (
            <>
              <GradingView grading={streaming}></GradingView>
              <ThinkingDots label="The mentor is still writing"></ThinkingDots>
            </>
          ) : (
            <ThinkingDots label="Reading your answer" visible></ThinkingDots>
          )}
        </Panel>
      )}
      {grading && (
        <Panel result>
          <GradingView grading={grading}></GradingView>
          <Translation question={question}></Translation>
          <GradeAndNext
            attemptId={item.attemptId}
            base={grading.rating}
            textShown={shown}
            by="mentor"
            onNext={(value, gradeBy) =>
              finishItem(item, question, {
                grade: value,
                gradeBy,
                textShown: shown,
                replays,
                answers: null,
              })
            }
          ></GradeAndNext>
        </Panel>
      )}
    </>
  )
}

const Verdict = ({ outcome }: { outcome: BlankOutcome }) => {
  const { label, Icon, tone } = OUTCOME[outcome]
  return (
    <p className="flex items-center gap-2 text-body text-fg">
      <Icon className={cn("size-5", tone)} aria-hidden="true"></Icon>
      {label}
    </p>
  )
}

const ClozeQuestion = ({ item, question, corner }: { item: SessionItem; question: Question; corner: ReactNode }) => {
  const parts = clozeParts(question.sentence.text, question.sentence.span, item.card.forms) ?? []
  const blanks = parts.filter(part => part.blank)
  const [answers, setAnswers] = useState<string[]>(() => blanks.map(() => ""))
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const [replays, setReplays] = useState(0)
  const [result, setResult] = useState<ReturnType<typeof gradeCloze> | null>(null)
  const [overflowed, setOverflowed] = useState<boolean[]>([])
  const check = () => {
    if (result || answers.every(answer => answer.trim() === "")) return
    const graded = gradeCloze(answers, parts, item.card.forms)
    setResult(graded)
    setOverflowed(inputs.current.map(input => input !== null && input.scrollWidth > input.clientWidth))
    usePageContext.getState().setReviewAnswer(
      item.attemptId,
      reviewAnswer({
        answer: answers.map(answer => answer.trim() || "—").join(" … "),
        grade: gradeLabel(defaultGrade(graded.grade, false)),
        grading: null,
      }),
    )
  }

  return (
    <>
      <PlayButton
        item={item}
        question={question}
        onPlay={() => setReplays(count => count + 1)}
        corner={corner}
      ></PlayButton>
      <div className="mt-4">
        <p className="text-sentence text-fg-soft">
          {parts.map((part, index) => {
            if (!part.blank) return <span key={index}>{part.text}</span>
            const outcome = result?.outcomes[part.index]
            if (outcome) {
              return (
                <span
                  key={index}
                  className={cn(
                    overflowed[part.index]
                      ? "underline decoration-2 underline-offset-4 wrap-break-word [text-decoration-skip-ink:none]"
                      : "mx-1 inline-block w-32 border-b-2 border-current text-center",
                    OUTCOME[outcome].tone,
                  )}
                >
                  {answers[part.index].trim() || "—"}
                  <span className="sr-only"> ({OUTCOME[outcome].label})</span>
                </span>
              )
            }
            return (
              <input
                key={index}
                autoFocus={part.index === 0 && typesWithoutTapping()}
                aria-label={`Blank ${part.index + 1} of ${blanks.length}`}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={answers[part.index]}
                onChange={event =>
                  setAnswers(current => current.map((answer, at) => (at === part.index ? event.target.value : answer)))
                }
                ref={input => {
                  inputs.current[part.index] = input
                }}
                enterKeyHint={part.index < blanks.length - 1 ? "next" : "done"}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    const next = inputs.current[part.index + 1]
                    if (next) next.focus({ preventScroll: true })
                    else check()
                  }
                }}
                className="mx-1 w-32 border-b-2 border-fg/30 bg-transparent text-center text-sentence text-fg outline-hidden focus-visible:border-focus"
              ></input>
            )
          })}
        </p>
      </div>
      {!result && (
        <div className="mt-6 flex justify-end">
          <Button size="lg" disabled={answers.every(answer => answer.trim() === "")} onClick={check}>
            Check
          </Button>
        </div>
      )}
      {result && (
        <Panel result>
          <Verdict outcome={result.outcome}></Verdict>
          {result.outcome !== "exact" && (
            <Section title="Answer">
              <p className="text-body text-fg-soft">
                <span className="font-medium text-fg">{blanks.map(blank => blank.text).join(" … ")}</span>
                {item.card.senseZh && (
                  <>
                    {" · "}
                    <span lang={LEARNER_LANGUAGE}>{item.card.senseZh}</span>
                  </>
                )}
              </p>
            </Section>
          )}
          <Translation question={question}></Translation>
          <GradeAndNext
            attemptId={item.attemptId}
            base={result.grade}
            textShown={false}
            by="machine"
            onNext={(value, gradeBy) =>
              finishItem(item, question, { grade: value, gradeBy, textShown: false, replays, answers })
            }
          ></GradeAndNext>
        </Panel>
      )}
    </>
  )
}

const QuestionCard = ({
  sessionId,
  item,
  question,
  hidden = false,
}: {
  sessionId: string
  item: SessionItem
  question: Question
  hidden?: boolean
}) => (
  <article hidden={hidden} className="flex flex-col rounded-card bg-scrim/30 p-6 md:p-8">
    {question.kind === "cloze" ? (
      <ClozeQuestion item={item} question={question} corner={<ReviewCount></ReviewCount>}></ClozeQuestion>
    ) : (
      <TranslateQuestion
        sessionId={sessionId}
        item={item}
        question={question}
        hidden={hidden}
        corner={<ReviewCount></ReviewCount>}
      ></TranslateQuestion>
    )}
  </article>
)

export default QuestionCard
