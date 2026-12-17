"use client"

import { Popover } from "@base-ui/react/popover"
import clsx from "clsx"
import { Check, Ear, LoaderCircle, Mic, Pause, Square, Volume2 } from "lucide-react"

import { type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import type { WordPractice, WordTakeState } from "@/hooks/use-word-take"
import { shadowParts } from "@/lib/shadow-caption"
import type { ShadowHint } from "@/lib/shadow-hint"
import { type KeptTake, type WordTake, litShown } from "@/lib/shadow-kept"

import { bare } from "../../../shared/shadow.ts"

export const HINT_SELECTOR = "[data-shadow-hint]"
const KEEPS_HINT = "[data-keeps-hint]"

const keepsHint = (event: Event) => {
  if (event instanceof FocusEvent)
    return (
      event.relatedTarget === null ||
      (event.relatedTarget instanceof Element && event.relatedTarget.closest(KEEPS_HINT) !== null)
    )
  return event.target instanceof Element && event.target.closest(KEEPS_HINT) !== null
}

export interface WordSpeech {
  speak: (word: string) => void
  waiting: string | null
}

const NO_WORDS: KeptTake["words"] = {}

interface ShadowLineProps {
  text: string
  lit: readonly boolean[] | null
  hints: readonly (ShadowHint | null)[] | null
  offsets?: number[] | null
  elapsedMs: number | null
  picked: number | null
  onPick: (word: number | null) => void
  speech: WordSpeech
  focusWord?: string
  disabled?: boolean
  practice?: WordPractice
}

const HintBody = ({ hint, speech, busy }: { hint: ShadowHint; speech: WordSpeech; busy: boolean }) => {
  const say = hint.say
  return (
    <div className="flex items-start gap-2">
      <Button
        variant="icon"
        size="sm"
        className="shrink-0"
        aria-label="Hear this word"
        disabled={!say || busy}
        onClick={() => say && speech.speak(say)}
      >
        {say && speech.waiting === say ? (
          <LoaderCircle className="animate-spin" aria-hidden="true" />
        ) : (
          <Volume2 aria-hidden="true" />
        )}
      </Button>
      <div className="flex min-w-0 flex-col gap-1 pt-1">
        <Popover.Title className="text-body font-medium text-fg">
          {hint.phonetic && "“"}
          {hint.parts.map((part, i) => (
            <span key={i}>
              {i > 0 && "·"}
              {part.weak ? <span className="text-fresh">{part.text}</span> : part.text}
            </span>
          ))}
          {hint.phonetic && "”"}
        </Popover.Title>
        <Popover.Description className="text-meta text-fg-muted">{hint.message}</Popover.Description>
      </div>
    </div>
  )
}

const holdWidth = (node: HTMLElement, steady: boolean) => {
  node.style.width = ""
  if (steady) node.style.width = `${Math.ceil(parseFloat(getComputedStyle(node).width))}px`
}

const statusOf = (state: WordTakeState, take: WordTake | null) => {
  if (state.phase === "starting") return <span className="text-meta text-fg-muted">One moment</span>
  if (state.phase === "recording") return <span className="text-meta text-fg">Listening…</span>
  if (state.phase === "scoring") return <span className="text-meta text-fg-muted">Scoring…</span>
  if (state.phase === "error") return <span className="text-meta text-fg-muted">{state.message}</span>
  if (take?.verdict.verdict === "right")
    return (
      <span className="flex items-center gap-1 text-meta text-fg-muted">
        <Check className="size-4 text-success" aria-hidden="true" />
        That’s it.
      </span>
    )
  if (take) return <span className="text-meta text-fg-muted">Not yet. Try again.</span>
  return <span className="text-meta text-fg-muted">Say just this word</span>
}

const WordRow = ({ word, practice, take }: { word: number; practice: WordPractice; take: WordTake | null }) => {
  const { wordTake } = practice
  const state: WordTakeState =
    wordTake.state.phase !== "idle" && wordTake.state.word === word ? wordTake.state : { phase: "idle" }
  const busy = state.phase === "starting" || state.phase === "recording" || state.phase === "scoring"
  const pressMic = () => {
    if (state.phase === "recording") wordTake.finish()
    else if (state.phase === "starting") wordTake.discard()
    else if (state.phase !== "scoring") {
      practice.beforeStart()
      void wordTake.start({ slug: practice.slug, sentence: practice.sentence, id: practice.take.id, word })
    }
  }
  const hearing = take !== null && practice.hearing === take.url
  return (
    <div className="flex items-center gap-2 border-t border-fg/10 pt-3">
      <Button
        variant="icon"
        size="sm"
        className="shrink-0"
        aria-label={
          state.phase === "recording"
            ? "Stop and score"
            : state.phase === "starting"
              ? "Cancel recording"
              : state.phase === "scoring"
                ? "Scoring"
                : "Record yourself saying this word"
        }
        onClick={pressMic}
      >
        {state.phase === "recording" ? (
          <Square className="size-4" aria-hidden="true" />
        ) : busy ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Mic className="size-4" aria-hidden="true" />
        )}
      </Button>
      <div className="grid min-w-0 grid-cols-1">
        <div aria-hidden="true" className="invisible col-start-1 row-start-1 flex items-center gap-2">
          <span className="size-9 shrink-0"></span>
          <span className="text-meta">Not yet. Try again.</span>
        </div>
        <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
          {take && !busy && (
            <Button
              variant="icon"
              size="sm"
              className="shrink-0"
              aria-label={hearing ? "Stop your recording" : "Play your recording of this word"}
              onClick={() => practice.hear(take.url)}
            >
              {hearing ? (
                <Pause className="size-4" aria-hidden="true" />
              ) : (
                <Ear className="size-4" aria-hidden="true" />
              )}
            </Button>
          )}
          {statusOf(state, take)}
        </div>
      </div>
    </div>
  )
}

export const ShadowLine = ({
  text,
  lit,
  hints,
  offsets,
  elapsedMs,
  picked,
  onPick,
  speech,
  focusWord,
  disabled = false,
  practice,
}: ShadowLineProps) => {
  const [handle] = useState(() => Popover.createHandle())
  const scope = useId()
  const words = practice?.take.words ?? NO_WORDS
  const hintAt = (word: number | null) => (word === null ? null : (words[word]?.verdict.hint ?? hints?.[word] ?? null))
  const pickedHint = hintAt(picked)
  const [held, setHeld] = useState<number | null>(null)
  const steady = practice !== undefined
  const popup = useRef<HTMLDivElement | null>(null)
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      popup.current = node
      if (node) holdWidth(node, steady)
    },
    [steady],
  )
  useLayoutEffect(() => {
    if (popup.current && held !== null) holdWidth(popup.current, steady)
  }, [held, steady])
  if (pickedHint && picked !== held) setHeld(picked)
  const shown = hintAt(held)
  const triggerId = (word: number) => `${scope}-w${word}`
  const parts = shadowParts({
    text,
    lit: litShown(lit, words, held ?? picked),
    offsets,
    elapsedMs,
    picked: pickedHint ? picked : null,
  })
  const focus = focusWord && !lit ? bare(focusWord) : null

  const rendered: ReactNode[] = parts.map(part => {
    if (part.word === null) return part.text
    const hint = part.dim ? (hints?.[part.word] ?? null) : null
    const sweeping = part.spoken !== null
    if (hint)
      return (
        <Button
          key={`w${part.word}`}
          variant="text"
          size="inline"
          disabled={disabled}
          render={<Popover.Trigger handle={handle} id={triggerId(part.word)} />}
          className={clsx(
            "underline-offset-4",
            part.picked
              ? "text-fresh underline"
              : sweeping
                ? clsx("transition-colors duration-75", part.spoken ? "text-fg" : "text-fg-muted")
                : "text-fg-faint underline decoration-dotted",
          )}
        >
          {part.text}
        </Button>
      )
    const look = sweeping
      ? clsx("transition-colors duration-75", !part.spoken && "text-fg-muted")
      : part.dim
        ? "text-fg-faint"
        : focus && bare(part.text) === focus
          ? "text-fresh"
          : null
    return look ? (
      <span key={`w${part.word}`} className={look}>
        {part.text}
      </span>
    ) : (
      part.text
    )
  })

  return (
    <>
      {rendered}
      <Popover.Root
        handle={handle}
        open={pickedHint !== null}
        triggerId={pickedHint && picked !== null ? triggerId(picked) : null}
        onOpenChange={(open, details) => {
          if (open) {
            const id = details.trigger?.id ?? ""
            const word = Number(id.slice(id.lastIndexOf("-w") + 2))
            onPick(Number.isInteger(word) ? word : null)
            return
          }
          if ((details.reason === "outside-press" || details.reason === "focus-out") && keepsHint(details.event)) {
            details.cancel()
            return
          }
          onPick(null)
        }}
        onOpenChangeComplete={open => {
          if (!open) setHeld(null)
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            className="z-popup outline-hidden"
            side="top"
            align="center"
            sideOffset={8}
            collisionPadding={16}
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
          >
            <Popover.Popup
              ref={attach}
              initialFocus={false}
              finalFocus={false}
              data-base-ui-swipe-ignore=""
              data-shadow-hint=""
              className="flex w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col gap-3 rounded-card border border-fg/10 bg-page p-4 outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0 tablet:w-max tablet:max-w-96"
            >
              <Popover.Arrow className="relative block h-1.5 w-3 overflow-clip data-[side=bottom]:top-[-5px] data-[side=top]:bottom-[-5px] data-[side=top]:rotate-180 before:absolute before:bottom-0 before:left-1/2 before:size-2 before:[transform:translate(-50%,50%)_rotate(45deg)] before:border before:border-fg/10 before:bg-page before:content-['']" />
              {shown && held !== null && (
                <>
                  <HintBody
                    hint={shown}
                    speech={speech}
                    busy={
                      practice !== undefined &&
                      practice.wordTake.busy &&
                      practice.wordTake.state.phase !== "idle" &&
                      practice.wordTake.state.word === held
                    }
                  ></HintBody>
                  {practice && <WordRow word={held} practice={practice} take={words[held] ?? null}></WordRow>}
                </>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  )
}
