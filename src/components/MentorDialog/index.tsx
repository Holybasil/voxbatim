"use client"

import { Dialog } from "@base-ui/react/dialog"
import clsx from "clsx"
import { X } from "lucide-react"
import { MotionConfig, type Transition, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

import {
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import AskButton from "@/components/AskButton"
import SentencePlay from "@/components/SentencePlay"
import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { useAskBox } from "@/hooks/use-ask-box"
import { offsetIn, useFollowAnswer } from "@/hooks/use-follow-answer"
import { useMediaQuery } from "@/hooks/use-media-query"
import { SignInReturnContext, useSaveExpression } from "@/hooks/use-save-expression"
import { dismissKeyboardAfterSend, pressBoxToFocus } from "@/hooks/use-send-tap"
import { useTapFocusInPlace } from "@/hooks/use-tap-focus-in-place"
import { isAnswering, withReturned } from "@/lib/ask-phase"
import { cardState, diffBase, jumpSource, revisionEnrich, revisionLemma, senseOf, sourcesOf } from "@/lib/card-source"
import { crashSwitch } from "@/lib/crash-switch"
import { pausedUntilOfError, untilLabel } from "@/lib/db-paused"
import { caption } from "@/lib/fonts"
import { type MentorFailure, USED_UP, failureOf } from "@/lib/mentor-exchange"
import {
  justAnswered,
  takeReturned,
  useAnalysis,
  useAnalysisDraft,
  useAsk,
  useAskTurn,
  useStopAsk,
  wasGenerated,
} from "@/lib/mentor-sync"
import { SLIDE_SECONDS } from "@/lib/motion"
import { MENTOR_NOT_SET_UP } from "@/lib/not-set-up"
import { parsePartialJson } from "@/lib/partial-json"
import { revealTop } from "@/lib/reveal"
import { INPUT_EVENTS } from "@/lib/scroll-intent-events"
import {
  MAX_QUESTION_LENGTH,
  ONE_MORE_SECOND,
  type PlacedExpression,
  draftAnalysis,
  enrichOf,
  mentorStage,
  mentorStatus,
} from "@/lib/sentence-analysis"
import { type UnitDraft, newId } from "@/lib/units-store"
import { useNotices } from "@/stores/notices"
import { subscribeViewport } from "@/utils/visual-viewport"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import { lemmaKey } from "../../../shared/lemma-key.ts"
import { type CardControls, type DiffTarget, cardIn, cardKey } from "./ExpressionCard"
import MentorAnalysis from "./MentorAnalysis"
import MentorChat from "./MentorChat"
import { type SavedBeforeCard, type SavedBeforeControls, SavesOver, useSavedBefore } from "./SavedBefore"

interface MorphStart {
  top: number
  height: number
}

interface MentorDialogProps {
  open: boolean
  onClose: () => void
  slug: string
  episodeName: string
  sentenceText: string
  sentence: ReactNode
  sentenceZh: string | null
  before: string[]
  after: string[]
  sounding: boolean
  loading: boolean
  onPress: () => void
  morphStart: MorphStart | null
  finalFocus: () => boolean
  signInHref: string
  note?: ReactNode
  contextReady?: boolean
  onOpenChangeComplete?: (open: boolean) => void
  stored?: boolean
}

const FAILURE_TEXT: Record<MentorFailure, string> = {
  "signed-out": "Sign in to see the mentor's analysis. Listening, captions and translations don't need it.",
  changed: "This line changed. Reload the page.",
  fuse: USED_UP,
  "not-set-up": MENTOR_NOT_SET_UP,
  model: "The mentor couldn't answer this time.",
  storage: "The server couldn't store the mentor's answer.",
  paused: "The mentor is paused.",
  "no-analysis": "The mentor needs to analyse this line before you can ask about it.",
  unreachable: "The server wasn't reachable.",
}

const failureText = (error: unknown) => {
  const until = pausedUntilOfError(error)
  return until ? `The mentor is paused until ${untilLabel(until)}.` : FAILURE_TEXT[failureOf(error)]
}

const SAVE_UNAVAILABLE =
  "Expressions are saved from the mentor's analysis, so nothing here can be saved until it answers."

const WIDE = "(min-width: 48rem)"

const RESHAPE: Transition = { type: "spring", duration: 0.25, bounce: 0 }

const THINKING = ["Thinking…", "Hmm, thinking about it…", "Let me look closer…", "Almost there…"]

const THINKING_STEP_MS = 2000

const JUMP_INSET = 24

const scrollToCard = (
  pane: HTMLElement,
  card: HTMLElement,
  insets: { topInset: number; bottomInset: number },
  reduceMotion: boolean | null,
) => {
  const top = revealTop({
    cardTop: offsetIn(pane, card) ?? 0,
    cardHeight: card.getBoundingClientRect().height,
    scrollTop: pane.scrollTop,
    clientHeight: pane.clientHeight,
    scrollHeight: pane.scrollHeight,
    ...insets,
  })
  if (top === null) return false
  pane.scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" })
  return true
}

const viewportBox = () => {
  const viewport = window.visualViewport
  if (!viewport) return ""
  const layout = document.documentElement.clientHeight
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const dialogBottom = layout - 2 * rem
  const lift = Math.max(0, Math.round(dialogBottom - viewport.height))
  return `${viewport.offsetTop} ${viewport.height} ${lift}`
}

const useViewport = () => {
  const box = useSyncExternalStore(subscribeViewport, viewportBox, () => "")
  const [top, height, lift] = box ? box.split(" ").map(Number) : [0, null, 0]
  const style = {
    "--mentor-top": `${top}px`,
    "--mentor-height": height === null ? "100dvh" : `${height}px`,
    "--mentor-lift": `${lift}px`,
  } as CSSProperties
  return { style, lift }
}

const usePopupHeight = (open: boolean) => {
  const popup = useRef<HTMLDivElement | null>(null)
  const moving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const reduceMotion = useReducedMotion()
  const wide = useMediaQuery(WIDE, true)

  const fit = useCallback(
    (height: number | null, sliding: boolean) => {
      const frame = popup.current
      if (!frame || !wide) return
      if ((sliding || height === null || !frame.style.height) && !reduceMotion) {
        clearTimeout(moving.current)
        frame.style.transition = `height ${SLIDE_SECONDS * 1000}ms var(--ease-drawer)`
        moving.current = setTimeout(() => popup.current?.style.removeProperty("transition"), SLIDE_SECONDS * 1000)
      }
      if (height === null) frame.style.removeProperty("height")
      else frame.style.height = `${height + frame.offsetHeight - frame.clientHeight}px`
    },
    [reduceMotion, wide],
  )

  useEffect(() => {
    if (!open) popup.current?.style.removeProperty("transition")
  }, [open])
  useEffect(() => {
    if (!wide) popup.current?.style.removeProperty("height")
  }, [wide])

  return { popup, fit }
}

const MentorDialogBody = ({
  open,
  slug,
  episodeName,
  sentenceText,
  sentence,
  sentenceZh,
  before,
  after,
  sounding,
  loading,
  onPress,
  signInHref,
  note,
  contextReady = true,
  stored = false,
  onHeight,
  lift,
  settled,
  morphing,
}: Omit<MentorDialogProps, "onClose" | "morphStart" | "finalFocus" | "onOpenChangeComplete"> & {
  onHeight: (height: number | null, sliding: boolean) => void
  lift: number
  settled: boolean
  morphing: boolean
}) => {
  const analysis = useAnalysis(
    (open || settled) && contextReady ? { slug, sentenceText, episodeName, before, after } : null,
  )
  const ask = useAsk(slug, sentenceText)
  const stopAsk = useStopAsk(slug, sentenceText)
  const turn = useAskTurn(slug, sentenceText)
  const asking = isAnswering(turn)
  const [question, setQuestion] = useState("")
  const [askedHere, setAskedHere] = useState(turn !== null)
  const [layerOpen, setLayerOpen] = useState(false)
  const [thinkingStep, setThinkingStep] = useState(0)
  const [diffing, setDiffing] = useState<DiffTarget | null>(null)
  const [saves, setSaves] = useState<{ card: SavedBeforeCard; layer: boolean } | null>(null)
  const [lifted, setLifted] = useState<{ span: string; layer: boolean } | null>(null)
  const [layerJump, setLayerJump] = useState<string | null>(null)
  const [nudged, setNudged] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const [layerShown, setLayerShown] = useState(false)
  const questionField = useRef<HTMLTextAreaElement | null>(null)
  const layerBody = useRef<HTMLDivElement | null>(null)
  const [layerEl, setLayerEl] = useState<HTMLDivElement | null>(null)
  const layerRef = useCallback((element: HTMLDivElement | null) => {
    layerBody.current = element
    setLayerEl(element)
  }, [])
  const reduceMotion = useReducedMotion()
  const { savedUnitFor, saveRevision, updateCard } = useSaveExpression(signInHref)
  const wide = useMediaQuery(WIDE, true)
  const tapFocus = useTapFocusInPlace(wide)
  const column = useRef<HTMLDivElement | null>(null)
  const analysisPane = useRef<HTMLElement | null>(null)
  const conversation = useRef<HTMLElement | null>(null)
  const topEdge = useRef<HTMLDivElement | null>(null)
  const bottomEdge = useRef<HTMLDivElement | null>(null)
  const liftedBy = useRef(lift)
  const liftedPane = useRef<HTMLElement | null>(null)
  const jumpingTo = useRef<HTMLElement | null>(null)
  const scrolledTo = useRef(new WeakMap<Element, number>())
  const noteScroll = (event: UIEvent<HTMLElement>) =>
    scrolledTo.current.set(event.currentTarget, event.currentTarget.scrollTop)

  const answer = analysis.data?.status === "done" ? analysis.data : null
  const failure = analysis.isError && !analysis.isFetching ? failureOf(analysis.error) : null
  const paused = useNotices(state => state.paused)
  const offline = useNotices(state => state.offline)
  const stage = mentorStage({
    analysisDone: answer !== null,
    messageCount: answer?.messages.length ?? 0,
    asking: turn !== null || (wide && askedHere),
    askFailed: ask.isError,
  })
  const split = stage === "split"
  const analysisDraft = useAnalysisDraft(slug, sentenceText)
  const streamed = useMemo(
    () => (answer ? null : draftAnalysis(parsePartialJson(analysisDraft), sentenceText)),
    [answer, analysisDraft, sentenceText],
  )

  if (wide && layerOpen) setLayerOpen(false)
  if (turn !== null && !askedHere) setAskedHere(true)
  if (!asking && thinkingStep !== 0) setThinkingStep(0)

  const status = mentorStatus({
    failed: failure !== null,
    done: answer !== null,
    thinking:
      turn === null || !asking || turn.phase === "offline"
        ? null
        : turn.phase === "connecting"
          ? ONE_MORE_SECOND
          : THINKING[thinkingStep % THINKING.length],
    stored,
    generated: wasGenerated(slug, sentenceText),
  })

  useEffect(() => {
    if (!asking) return
    const timer = setInterval(() => setThinkingStep(step => step + 1), THINKING_STEP_MS)
    return () => clearInterval(timer)
  }, [asking])

  useEffect(
    () => takeReturned(slug, sentenceText, back => setQuestion(current => withReturned(current, back))),
    [slug, sentenceText],
  )

  useLayoutEffect(() => {
    const grew = lift - liftedBy.current
    liftedBy.current = lift
    if (grew === 0 || !wide) return
    const target = jumpingTo.current
    if (lift === 0) jumpingTo.current = null
    if (grew < 0 && target && conversation.current?.contains(target)) {
      const insets = { topInset: JUMP_INSET, bottomInset: JUMP_INSET + lift }
      scrollToCard(conversation.current, target, insets, reduceMotion)
      return
    }
    if (grew > 0) liftedPane.current = split ? conversation.current : analysisPane.current
    const scroller = liftedPane.current
    if (!scroller || (grew < 0 && asking && scroller === conversation.current)) return
    scroller.scrollTop = (scrolledTo.current.get(scroller) ?? scroller.scrollTop) + grew
    scrolledTo.current.set(scroller, scroller.scrollTop)
  }, [lift, wide, split, asking, reduceMotion])

  const { stop: stopFollowing } = useFollowAnswer({
    column,
    conversation,
    wide,
    shown: split && answer !== null,
    settled,
    asking: asking ? turn!.id : null,
  })

  const draftFor = (expression: PlacedExpression): UnitDraft | null => {
    const enrich = enrichOf(expression)
    if (!enrich) return null
    return { slug, sentenceText, selectedText: expression.span, sentenceZh, enrich }
  }

  const sources = useMemo(() => (answer ? sourcesOf(answer.analysis.expressions, answer.messages) : null), [answer])
  const unitAt = (span: string) => savedUnitFor({ slug, sentenceText, selectedText: span, sentenceZh: null })
  const diffUnit = diffing ? unitAt(diffing.span) : undefined
  const diffState = diffing && sources ? cardState(diffUnit, diffing.source, sources, diffing.span) : null
  const activeDiff = diffState === "updatable" || diffState === "revision" ? diffing : null
  const hostOf = (target: DiffTarget) =>
    sources ? diffBase(unitAt(target.span), target.source, sources, target.span) : null
  const inAnalysis = activeDiff ? hostOf(activeDiff) === "" : true
  if (diffing && sources && !activeDiff) setDiffing(null)

  const savesHere = useSavedBefore(
    slug,
    sentenceText,
    (answer?.analysis.expressions ?? streamed?.expressions ?? []).map(({ span, lemma }) => {
      const enrich = unitAt(span)?.enrich
      return { span, lemmaKey: enrich?.lemmaKey ?? lemmaKey(lemma), lemma: enrich?.lemmaDisplay ?? lemma }
    }),
  )
  const savesFound = saves ? savesHere.found?.get(saves.card.label) : null
  const openSaves = saves && savesFound ? { card: saves.card, found: savesFound } : null
  if (saves?.layer && wide) setSaves(null)

  if (saves && !openSaves) setSaves(null)

  const savedBeforeIn = (layer: boolean): SavedBeforeControls => ({
    ...savesHere,
    lifted: lifted?.layer === layer ? lifted.span : null,
    onOpen: card => {
      setSaves({ card, layer })
      setLifted({ span: card.span, layer })
    },
  })

  const openLayer = (open: boolean) => {
    setLayerOpen(open)
    if (!open) setDiffing(null)
  }

  const diffKey = activeDiff ? cardKey(activeDiff.source, activeDiff.span) : null
  const reveal = useRef<{ card: HTMLElement | null } | null>(null)
  const edgeInsets = (pane: HTMLElement) => {
    const box = pane.getBoundingClientRect()
    return {
      topInset: topEdge.current ? topEdge.current.getBoundingClientRect().bottom - box.top : 0,
      bottomInset: bottomEdge.current ? box.bottom - bottomEdge.current.getBoundingClientRect().top : 0,
    }
  }
  const revealCard = useCallback(() => {
    const pane = !inAnalysis
      ? wide
        ? conversation.current
        : column.current
      : wide
        ? analysisPane.current
        : layerShown
          ? layerBody.current
          : null
    const card = reveal.current?.card
    if (!pane || !card || !pane.contains(card)) return
    reveal.current = null
    const insets = wide && inAnalysis ? edgeInsets(pane) : { topInset: 0, bottomInset: 0 }
    scrollToCard(pane, card, insets, reduceMotion)
  }, [wide, inAnalysis, layerShown, reduceMotion])
  useEffect(() => {
    reveal.current = diffKey ? { card: null } : null
  }, [diffKey])
  useEffect(revealCard, [revealCard])
  useEffect(() => {
    const pane = !inAnalysis ? (wide ? conversation.current : column.current) : wide ? analysisPane.current : layerEl
    if (!pane || !diffKey) return
    const cancel = () => {
      reveal.current = null
    }
    for (const type of INPUT_EVENTS) pane.addEventListener(type, cancel, { passive: true })
    return () => {
      for (const type of INPUT_EVENTS) pane.removeEventListener(type, cancel)
    }
  }, [wide, inAnalysis, layerEl, diffKey])

  const jumpToAnalysis = (pane: HTMLElement | null, span: string) => {
    const card = pane && cardIn(pane, "", span)
    if (!card) return
    const insets = wide ? edgeInsets(pane) : { topInset: JUMP_INSET, bottomInset: JUMP_INSET }
    if (!scrollToCard(pane, card, insets, reduceMotion) && !reduceMotion) setNudged(cardKey("", span))
  }

  const controls: CardControls | undefined = sources
    ? {
        sources,
        diffing: activeDiff,
        nudged,
        onDiffShown: card => {
          const container = !inAnalysis
            ? wide
              ? conversation.current
              : column.current
            : wide
              ? analysisPane.current
              : layerBody.current
          if (!reveal.current || !container?.contains(card)) return
          reveal.current.card = card
          revealCard()
        },
        onJump: span => {
          const source = jumpSource(unitAt(span), sources, span)
          if (source === null) return
          if (source === "") {
            if (wide) jumpToAnalysis(analysisPane.current, span)
            else {
              setLayerJump(span)
              setLayerOpen(true)
            }
            return
          }
          const pane = wide ? conversation.current : column.current
          const card = pane && cardIn(pane, source, span)
          if (!card) return
          stopFollowing()
          const insets = { topInset: JUMP_INSET, bottomInset: JUMP_INSET + (wide ? lift : 0) }
          if (scrollToCard(pane, card, insets, reduceMotion)) jumpingTo.current = wide && lift > 0 ? card : null
          else if (!reduceMotion) setNudged(cardKey(source, span))
        },
        onNudged: () => setNudged(null),
        onDiff: target => {
          const same = activeDiff?.source === target.source && activeDiff.span === target.span
          setDiffing(same ? null : target)
          if (!same && !wide && hostOf(target) === "") setLayerOpen(true)
        },
        onUpdate: async ({ draft, unit, span, source, expression, label }) => {
          const revised = { ...draft, contentSource: source }
          const enrich = unit ? null : revisionEnrich(sources, span, expression, source)
          const pending = unit
            ? updateCard(revised, {
                unit,
                source,
                senseZh: senseOf(expression),
                lemma: revisionLemma(unit.enrich, expression),
              })
            : enrich && saveRevision({ ...revised, enrich }, label)
          if (!pending) return
          const ok = await pending
          setDiffing(current => (current?.span === span ? null : current))
          if (ok) setAnnouncement(unit ? `Updated “${label}”` : `Saved “${label}”`)
        },
      }
    : undefined

  const buttonDimmed = asking || offline || question.trim() === ""

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = question.trim()
    if (!text || !answer || asking || offline) return
    if (box.refuseLong(text)) return
    setQuestion("")
    ask.mutate({ id: newId(), slug, sentenceText, question: text })
    dismissKeyboardAfterSend(questionField.current)
  }

  const box = useAskBox({
    turn,
    onStop: () => stopAsk.mutateAsync(),
    justAnswered: () => justAnswered(slug, sentenceText),
    submit,
  })

  const analysisBody = (layer: boolean) =>
    failure ? (
      <div className="flex flex-col items-start gap-2 border-t border-fg/10 pt-4">
        <p className="text-meta text-fg-muted">{failureText(analysis.error)}</p>
        {failure === "signed-out" && (
          <Button size="lg" render={<a href={signInHref} />} className="mt-6 self-center">
            Sign in
          </Button>
        )}
        {failure !== "signed-out" && <p className="text-meta text-fg-muted">{SAVE_UNAVAILABLE}</p>}
        {failure !== "signed-out" &&
          failure !== "fuse" &&
          failure !== "not-set-up" &&
          failure !== "changed" &&
          (failure !== "paused" || !paused) && (
            <Button size="lg" onClick={() => void analysis.refetch()} className="mt-6 self-center">
              Try again
            </Button>
          )}
      </div>
    ) : answer ? (
      <div className="border-t border-fg/10 pt-4">
        <MentorAnalysis
          result={answer.analysis}
          sentenceText={sentenceText}
          draftFor={draftFor}
          controls={controls}
          savedBefore={savedBeforeIn(layer)}
        ></MentorAnalysis>
      </div>
    ) : streamed && streamed.meaning_zh !== "" ? (
      <div className="flex flex-col gap-8 border-t border-fg/10 pt-4">
        <MentorAnalysis
          result={streamed}
          sentenceText={sentenceText}
          draftFor={draftFor}
          savedBefore={savedBeforeIn(layer)}
          streaming
        ></MentorAnalysis>
        <ThinkingDots label="The mentor is still writing"></ThinkingDots>
      </div>
    ) : (
      <div className="border-t border-fg/10 pt-4">
        <ThinkingDots label="The mentor is reading this sentence"></ThinkingDots>
      </div>
    )

  const play = <SentencePlay sounding={sounding} loading={loading} onPress={onPress} dots></SentencePlay>

  return (
    <SignInReturnContext value={signInHref}>
      <SavesOver
        saves={saves?.layer === false ? openSaves : null}
        open={open}
        onBack={() => setSaves(null)}
        onHeight={onHeight}
        onUncovered={() => setLifted(null)}
        className={clsx(
          "flex min-h-0 flex-1 flex-col md:absolute md:inset-x-0 md:bottom-0 md:grid md:grid-cols-2 md:grid-rows-[auto_minmax(0,1fr)_auto]",
          lifted ? "md:h-[calc(min(48rem,100dvh-3rem)-2px)]" : "md:h-full",
        )}
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-fg/10 pr-2 pl-4 md:col-span-2 md:col-start-1 md:row-start-1 md:pl-6">
          <MentorIcon className="text-fg"></MentorIcon>
          <p className="min-w-0 flex-1 truncate text-meta text-fg-soft">{status}</p>
          {split && (
            <Button variant="text" size="lg" className="shrink-0 md:hidden" onClick={() => setLayerOpen(true)}>
              Analysis
            </Button>
          )}
          <Button
            render={<Dialog.Close></Dialog.Close>}
            variant="icon"
            aria-label="Close"
            className="shrink-0 in-data-covered:invisible"
          >
            <X aria-hidden="true" />
          </Button>
        </header>

        <div ref={column} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain md:contents">
          <m.section
            ref={analysisPane}
            onScroll={noteScroll}
            layout={wide}
            layoutDependency={stage}
            layoutScroll
            transition={RESHAPE}
            aria-label="Analysis"
            className={clsx(
              "flex flex-col px-6 pt-4 pb-6 motion-reduce:transition-none md:relative md:z-raised md:row-start-2 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:bg-panel md:px-8 md:pt-6 md:pb-[calc(2rem+var(--mentor-lift))]",
              split
                ? "max-md:hidden md:col-start-1 md:row-span-2 md:border-r md:border-fg/10"
                : "md:col-span-2 md:col-start-1",
              morphing && "in-data-starting-style:pt-0 md:in-data-starting-style:pt-0",
              morphing && !settled && "transition-[padding] duration-300 ease-out",
            )}
          >
            <m.div
              layout={wide && "position"}
              layoutDependency={stage}
              transition={RESHAPE}
              className="flex w-full flex-col gap-8"
            >
              <div className={clsx("flex w-full items-start gap-3", !split && "md:mx-auto md:max-w-4xl")}>
                {play}
                <div className="flex min-w-0 flex-col gap-2">
                  <Dialog.Title className={clsx(caption.className, "text-caption text-fg")}>{sentence}</Dialog.Title>
                  {sentenceZh && (
                    <Dialog.Description lang={LEARNER_LANGUAGE} className="text-lead text-fg-muted">
                      {sentenceZh}
                    </Dialog.Description>
                  )}
                  {note}
                </div>
              </div>
              {settled && (
                <div className={clsx("w-full", !split && "md:mx-auto md:max-w-2xl")}>{analysisBody(false)}</div>
              )}
            </m.div>
          </m.section>

          {split && answer && (
            <section
              ref={conversation}
              onScroll={noteScroll}
              aria-label="Conversation"
              className="flex flex-col gap-8 px-6 pt-4 pb-4 md:col-start-2 md:row-start-2 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:px-8 md:pt-6 md:pb-[calc(1.5rem+var(--mentor-lift))]"
            >
              <MentorChat
                messages={answer.messages}
                turn={turn}
                error={ask.isError ? failureText(ask.error) : null}
                onRetry={() => ask.mutate("retry")}
                draftFor={draftFor}
                controls={controls}
              ></MentorChat>
            </section>
          )}
        </div>

        <div
          ref={topEdge}
          aria-hidden="true"
          className={clsx(
            "pointer-events-none relative z-edge hidden h-6 bg-panel/80 mask-b-from-0% backdrop-blur-md md:row-start-2 md:block md:self-start",
            split ? "md:col-start-1 md:mr-px" : "md:col-span-2 md:col-start-1",
          )}
        ></div>
        <div
          ref={bottomEdge}
          aria-hidden="true"
          className={clsx(
            "pointer-events-none relative z-edge hidden h-8 bg-panel/80 mask-t-from-0% backdrop-blur-md md:block md:-translate-y-(--mentor-lift) md:self-end",
            split
              ? "md:col-start-1 md:row-span-2 md:row-start-2 md:mr-px"
              : "md:col-span-2 md:col-start-1 md:row-start-2",
          )}
        ></div>
        {split && (
          <div
            aria-hidden="true"
            className="pointer-events-none relative z-edge hidden h-6 bg-panel/80 mask-b-from-0% backdrop-blur-md md:col-start-2 md:row-start-2 md:block md:self-start"
          ></div>
        )}
        {split && (
          <div
            aria-hidden="true"
            className="pointer-events-none relative z-edge hidden h-6 bg-panel/80 mask-t-from-0% backdrop-blur-md md:col-start-2 md:row-start-2 md:block md:-translate-y-(--mentor-lift) md:self-end"
          ></div>
        )}

        {answer && settled && (
          <div
            className={clsx(
              "relative z-edge shrink-0 md:row-start-3 md:-translate-y-(--mentor-lift)",
              split ? "md:col-start-2" : "md:col-span-2 md:col-start-1",
            )}
          >
            <m.form
              noValidate
              layout={wide}
              layoutDependency={stage}
              transition={RESHAPE}
              {...box.sendTap.form}
              onSubmit={box.submitByButton}
              className="flex justify-center border-t border-fg/10 bg-panel px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-4"
            >
              <m.div
                layout={wide && "position"}
                layoutDependency={stage}
                transition={RESHAPE}
                onMouseDown={event => pressBoxToFocus(event, questionField.current, wide)}
                className={clsx(
                  "glass flex min-h-12 w-full items-end gap-2 rounded-panel py-1 pr-2",
                  !split && "md:max-w-2xl",
                )}
              >
                <textarea
                  {...tapFocus}
                  ref={questionField}
                  value={question}
                  onChange={event => setQuestion(event.target.value)}
                  onKeyDown={box.onKeyDown}
                  maxLength={MAX_QUESTION_LENGTH}
                  rows={1}
                  placeholder="Anything else you want to know?"
                  aria-label="Ask the mentor about this sentence"
                  className="max-h-23 min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-4 text-body text-fg outline-hidden [field-sizing:content] placeholder:text-fg-faint"
                ></textarea>
                <AskButton
                  turn={turn}
                  onStop={box.stop}
                  dimmed={buttonDimmed}
                  label="Send question"
                  {...box.sendTap.button}
                ></AskButton>
              </m.div>
            </m.form>
          </div>
        )}
      </SavesOver>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      <Dialog.Root
        open={layerOpen && split && !wide}
        onOpenChange={openLayer}
        onOpenChangeComplete={shown => {
          setLayerShown(shown)
          if (shown && layerJump !== null) jumpToAnalysis(layerBody.current, layerJump)
          setLayerJump(null)
          if (!shown) {
            setSaves(null)
            setLifted(null)
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop
            forceRender
            data-mentor-dialog=""
            data-base-ui-swipe-ignore=""
            className="fixed inset-0 z-modal-nested bg-scrim/50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"
          />
          <Dialog.Popup
            data-mentor-dialog=""
            data-base-ui-swipe-ignore=""
            className="fixed inset-x-0 bottom-0 z-modal-nested flex max-h-[85dvh] flex-col rounded-t-panel border-t border-fg/10 bg-page text-fg-soft outline-hidden select-text transition-transform duration-200 data-ending-style:translate-y-full data-starting-style:translate-y-full"
          >
            <SavesOver
              saves={saves?.layer ? openSaves : null}
              open={layerOpen}
              onBack={() => setSaves(null)}
              onUncovered={() => setLifted(null)}
              className="flex min-h-0 flex-col"
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-fg/10 pr-2 pl-6">
                <Dialog.Title className="text-label font-medium tracking-wide text-fg-muted uppercase">
                  Analysis
                </Dialog.Title>
                <Button
                  render={<Dialog.Close></Dialog.Close>}
                  variant="icon"
                  aria-label="Close the analysis"
                  className="in-data-covered:invisible"
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
              <div
                ref={layerRef}
                className="flex min-h-0 flex-col gap-8 overflow-y-auto overscroll-contain px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
              >
                <div className="flex items-start gap-3">
                  {play}
                  <div className="flex min-w-0 flex-col gap-2">
                    <p className={clsx(caption.className, "text-caption text-fg")}>{sentence}</p>
                    {sentenceZh && (
                      <p lang={LEARNER_LANGUAGE} className="text-lead text-fg-muted">
                        {sentenceZh}
                      </p>
                    )}
                    {note}
                  </div>
                </div>
                {analysisBody(true)}
              </div>
            </SavesOver>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </SignInReturnContext>
  )
}

const MentorDialog = ({ open, onClose, morphStart, finalFocus, onOpenChangeComplete, ...body }: MentorDialogProps) => {
  crashSwitch("mentor-dialog")
  const viewport = useViewport()
  const { popup, fit } = usePopupHeight(open)
  const [settled, setSettled] = useState(false)
  const style = {
    ...viewport.style,
    "--morph-top": `${morphStart?.top ?? 0}px`,
    "--morph-height": morphStart ? `${morphStart.height}px` : "100%",
  } as CSSProperties

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) onClose()
      }}
      onOpenChangeComplete={next => {
        setSettled(next)
        onOpenChangeComplete?.(next)
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          forceRender
          data-mentor-dialog=""
          data-base-ui-swipe-ignore=""
          className="fixed inset-0 z-modal min-h-dvh bg-scrim/50 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none"
        />
        <Dialog.Popup
          ref={popup}
          initialFocus={popup}
          finalFocus={finalFocus}
          data-mentor-dialog=""
          data-base-ui-swipe-ignore=""
          style={style}
          className={clsx(
            "fixed inset-x-0 top-(--mentor-top) z-modal flex h-(--mentor-height) flex-col overflow-hidden bg-panel pt-[env(safe-area-inset-top)] text-fg-soft outline-hidden select-text motion-reduce:transition-none md:inset-x-auto md:top-[calc(100%-1.5rem+var(--mentor-top))] md:left-1/2 md:h-[min(48rem,calc(100dvh-3rem))] md:w-[min(72rem,calc(100vw-3rem))] md:max-h-[calc(100dvh-3rem)] md:-translate-x-1/2 md:-translate-y-full md:rounded-panel md:border md:border-fg/10 md:pt-0 ",
            morphStart
              ? "data-starting-style:h-(--morph-height) max-md:data-starting-style:inset-x-2 max-md:data-starting-style:top-(--morph-top) max-md:data-starting-style:rounded-panel max-md:data-starting-style:pt-0"
              : "data-starting-style:translate-y-full md:data-starting-style:-translate-y-[calc(100%-2rem)] md:data-starting-style:opacity-0",
            morphStart
              ? "data-ending-style:translate-y-full md:data-ending-style:translate-y-8"
              : "data-ending-style:translate-y-full md:data-ending-style:-translate-y-[calc(100%-2rem)] md:data-ending-style:opacity-0",
            (!settled || !open) &&
              "transition-[top,height,left,right,border-radius,translate,opacity] duration-300 ease-out",
          )}
        >
          <MotionConfig reducedMotion="user">
            <MentorDialogBody
              key={`${body.slug}-${body.sentenceText}`}
              open={open}
              lift={viewport.lift}
              settled={settled}
              morphing={morphStart !== null}
              onHeight={fit}
              {...body}
            ></MentorDialogBody>
          </MotionConfig>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export type { MorphStart }

export default MentorDialog
