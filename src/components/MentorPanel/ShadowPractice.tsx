"use client"

import clsx from "clsx"
import { CirclePause, CirclePlay, Ear, Loader2, Mic, Pause } from "lucide-react"

import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"

import ShadowLevel from "@/components/ShadowLevel"
import { ShadowLine, type WordSpeech } from "@/components/ShadowLine"
import { ShadowMic } from "@/components/ShadowLine/ShadowMic"
import { Button } from "@/components/ui/button"
import {
  CAPTIONS_FAILED,
  LINE_GONE,
  type SentencePlayer,
  loadSentence,
  useSentencePlayer,
} from "@/hooks/use-sentence-playback"
import { useShadowRecorder } from "@/hooks/use-shadow-recorder"
import { useWordAudio } from "@/hooks/use-word-audio"
import { type WordTaker, useWordTake } from "@/hooks/use-word-take"
import { loadEpisodeAssets } from "@/lib/episode-assets"
import { type ShadowLineRef, shadowPhrase } from "@/lib/mentor-overview"
import { chooseShadowWord, enoughShadow, shadowKept, shadowWords } from "@/lib/mentor-session-sync"
import { formatWeekRange } from "@/lib/records-grid"
import { findSentenceWindow } from "@/lib/sentence-audio"
import type { KeptTake } from "@/lib/shadow-kept"
import { canNext, currentLines, heard, next, othersLeft } from "@/lib/shadow-practice"
import { useMentorPanel } from "@/stores/mentor-panel"
import { useMentorSessions } from "@/stores/mentor-sessions"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import MentorLine from "./MentorLine"

type Playback = Pick<SentencePlayer, "playingId" | "isPaused" | "loadingId" | "elapsedMs" | "offsets" | "toggle">

type Found = { kind: "loading" } | { kind: "ok"; index: number } | { kind: "gone"; message: string }

const lineId = (line: ShadowLineRef) => `${line.slug}\u0000${line.sentence}`

const useFoundLine = (line: ShadowLineRef): Found => {
  const key = lineId(line)
  const [found, setFound] = useState<{ key: string; found: Found } | null>(null)
  useEffect(() => {
    let live = true
    loadEpisodeAssets(line.slug)
      .catch(() => null)
      .then(assets => {
        if (!live) return
        if (!assets) return setFound({ key, found: { kind: "gone", message: CAPTIONS_FAILED } })
        const window = findSentenceWindow(assets.rows, line.sentence)
        setFound({ key, found: window.ok ? { kind: "ok", index: window.index } : { kind: "gone", message: LINE_GONE } })
      })
    return () => {
      live = false
    }
  }, [key, line.slug, line.sentence])
  return found?.key === key ? found.found : { kind: "loading" }
}

const PANEL = "[data-mentor-panel]"

const pagePlaying = () =>
  [...document.querySelectorAll<HTMLAudioElement>("audio")].filter(audio => !audio.paused && !audio.closest(PANEL))

const useKept = (line: ShadowLineRef) =>
  useSyncExternalStore(
    shadowKept.subscribe,
    () => shadowKept.get(line.slug, line.sentence),
    () => null,
  )

interface Shared {
  player: Playback
  speech: WordSpeech
  focusWord: string
  picked: { id: string; word: number } | null
  onPick: (id: string, word: number | null) => void
  hearing: string | null
  hear: (url: string) => void
  busy: boolean
  word: {
    take: WordTaker
    beforeStart: () => void
    play: (url: string) => void
  }
}

const useYieldToPage = (recording: boolean, discardRecording: () => void) => {
  const open = useMentorPanel(state => state.open)

  useEffect(() => {
    if (!recording) return
    const onPlay = (event: Event) => {
      if (event.target instanceof HTMLAudioElement && !event.target.closest(PANEL)) discardRecording()
    }
    document.addEventListener("play", onPlay, true)
    return () => document.removeEventListener("play", onPlay, true)
  }, [recording, discardRecording])

  useEffect(() => {
    if (!open) discardRecording()
  }, [open, discardRecording])
}

const LineRow = ({
  line,
  shared,
  take,
  listening,
  play,
  children,
}: {
  line: ShadowLineRef
  shared: Shared
  take: KeptTake | null
  listening: boolean
  play: ReactNode
  children: ReactNode
}) => {
  const id = lineId(line)
  const { player } = shared
  const owns = player.playingId === id
  return (
    <div className="flex items-start">
      {play}
      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1.5">
        <p className={clsx("text-body", listening ? "text-fg-faint" : "text-fg")}>
          <ShadowLine
            text={line.sentence}
            lit={take?.lit ?? null}
            hints={take?.hints ?? null}
            offsets={owns ? player.offsets : null}
            elapsedMs={owns ? player.elapsedMs : null}
            picked={shared.picked?.id === id ? shared.picked.word : null}
            onPick={word => shared.onPick(id, word)}
            speech={shared.speech}
            focusWord={shared.focusWord}
            disabled={shared.busy}
            practice={
              take
                ? {
                    wordTake: shared.word.take,
                    slug: line.slug,
                    sentence: line.sentence,
                    take,
                    hearing: shared.hearing,
                    hear: shared.word.play,
                    beforeStart: shared.word.beforeStart,
                  }
                : undefined
            }
          ></ShadowLine>
        </p>
        {line.zh && (
          <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
            {line.zh}
          </p>
        )}
        {children}
      </div>
    </div>
  )
}

const PlayLine = ({ line, shared }: { line: ShadowLineRef; shared: Shared }) => {
  const { player } = shared
  const id = lineId(line)
  const owns = player.playingId === id
  const playing = owns && !player.isPaused
  const loading = player.loadingId === id
  return (
    <div data-keeps-hint={shared.picked?.id === id ? "" : undefined} className="contents">
      <Button
        variant="icon"
        size="sm"
        disabled={shared.busy || shared.word.take.busy}
        aria-label={`${playing ? "Pause" : loading ? "Loading" : "Play"} “${line.sentence}”`}
        onClick={() => player.toggle(id, () => loadSentence(line.slug, line.sentence))}
      >
        {loading ? (
          <Loader2 aria-hidden="true" className="animate-spin"></Loader2>
        ) : playing ? (
          <CirclePause aria-hidden="true"></CirclePause>
        ) : (
          <CirclePlay aria-hidden="true"></CirclePlay>
        )}
      </Button>
    </div>
  )
}

const EarButton = ({ url, shared }: { url: string; shared: Shared }) => (
  <Button
    variant="icon"
    aria-label={shared.hearing === url ? "Stop your recording" : "Play your recording"}
    className="shrink-0"
    onClick={() => shared.hear(url)}
  >
    {shared.hearing === url ? (
      <Pause className="size-4" aria-hidden="true" />
    ) : (
      <Ear className="size-4" aria-hidden="true" />
    )}
  </Button>
)

const PastLine = ({ line, shared }: { line: ShadowLineRef; shared: Shared }) => {
  const take = useKept(line)
  return (
    <LineRow
      line={line}
      shared={shared}
      take={take}
      listening={false}
      play={<PlayLine line={line} shared={shared}></PlayLine>}
    >
      {take && (
        <div className="-ml-3 flex items-center">
          <EarButton url={take.url} shared={shared}></EarButton>
        </div>
      )}
    </LineRow>
  )
}

const CurrentLine = ({
  line,
  shared,
  step,
  total,
  canGoOn,
  onHeard,
  onNext,
  onRecord,
  onBusy,
  prefetch,
}: {
  line: ShadowLineRef
  shared: Shared
  step: number
  total: number
  canGoOn: boolean
  onHeard: (sentence: string) => void
  onNext: () => void
  onRecord: () => void
  onBusy: (busy: boolean) => void
  prefetch: (hints: Parameters<ReturnType<typeof useWordAudio>["prefetch"]>[0]) => void
}) => {
  const found = useFoundLine(line)
  const shadow = useShadowRecorder({
    slug: line.slug,
    line: found.kind === "ok" ? found.index : -1,
    sentence: line.sentence,
    kept: shadowKept,
    outlives: true,
  })
  const recording = shadow.state.phase === "starting" || shadow.state.phase === "recording"
  const listening = shadow.state.phase === "recording" || shadow.state.phase === "scoring"
  const result = recording || shadow.state.phase === "scoring" ? null : shadow.result
  const scored = shadow.result
  const scoring = shadow.state.phase === "scoring"
  const { discardRecording } = shadow

  useEffect(() => {
    onBusy(recording)
    return () => onBusy(false)
  }, [recording, onBusy])

  useYieldToPage(recording, discardRecording)

  useEffect(() => {
    if (scored || found.kind === "gone") onHeard(line.sentence)
  }, [scored, found.kind, onHeard, line.sentence])

  useEffect(() => {
    if (scored) prefetch(scored.hints)
  }, [scored, prefetch])

  const pressMic = () => {
    if (shadow.state.phase === "recording") void shadow.finish()
    else if (shadow.state.phase === "starting") shadow.discard()
    else if (!scoring) {
      onRecord()
      pagePlaying().forEach(audio => audio.pause())
      void shadow.start()
    }
  }

  return (
    <LineRow
      line={line}
      shared={shared}
      take={result}
      listening={listening}
      play={
        shadow.state.phase === "recording" ? (
          <ShadowLevel analyser={shadow.analyser} className="h-9"></ShadowLevel>
        ) : (
          <PlayLine line={line} shared={shared}></PlayLine>
        )
      }
    >
      {found.kind === "gone" && <p className="text-meta text-fg-muted">{found.message}</p>}
      <div className="-ml-3 flex items-center">
        {found.kind === "ok" && <ShadowMic state={shadow.state} onPress={pressMic}></ShadowMic>}
        {shadow.mine && !recording && !scoring && <EarButton url={shadow.mine} shared={shared}></EarButton>}
        <span className="flex-1"></span>
        <span className={clsx("font-num text-meta text-fg-muted", canGoOn && "mr-3")}>
          {step} / {total}
        </span>
        {canGoOn && (
          <Button size="sm" disabled={recording || scoring} onClick={onNext}>
            Next
          </Button>
        )}
      </div>
      {shadow.state.phase === "error" && <p className="text-meta text-fg-muted">{shadow.state.message}</p>}
    </LineRow>
  )
}

const ShadowPractice = () => {
  const state = useMentorSessions(store => store.shadow)
  const update = useMentorSessions(store => store.updateShadow)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { audioRef, playingId, isPaused, loadingId, elapsedMs, offsets, error, toggle, stop } = useSentencePlayer()
  const player: Playback = { playingId, isPaused, loadingId, elapsedMs, offsets, toggle }
  const {
    audioRef: wordRef,
    prefetch,
    speak,
    silence: silenceWord,
    waiting,
  } = useWordAudio({ cache: shadowWords, onError: setFailure })
  const mineRef = useRef<HTMLAudioElement | null>(null)
  const [hearing, setHearing] = useState<string | null>(null)
  const [picked, setPicked] = useState<{ id: string; word: number } | null>(null)
  const end = useRef<HTMLDivElement>(null)

  const shown = state ? currentLines(state) : []
  const count = shown.length
  const done = state?.done ?? false
  const ended = state?.ended ?? false

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" })
  }, [count, done, ended])

  useEffect(() => {
    const own = audioRef.current
    const mine = mineRef.current
    const word = wordRef.current
    if (!own || !mine || !word) return
    const sentencePlays = () => {
      mine.pause()
      word.pause()
    }
    const minePlays = () => {
      stop()
      word.pause()
    }
    const wordPlays = () => {
      stop()
      mine.pause()
    }
    own.addEventListener("play", sentencePlays)
    mine.addEventListener("play", minePlays)
    word.addEventListener("play", wordPlays)
    return () => {
      own.removeEventListener("play", sentencePlays)
      mine.removeEventListener("play", minePlays)
      word.removeEventListener("play", wordPlays)
    }
  }, [audioRef, wordRef, stop])

  const wordTake = useWordTake(shadowKept)
  const discardWord = wordTake.discard
  useYieldToPage(wordTake.recording, wordTake.discardRecording)

  const play = (url: string) => {
    const element = mineRef.current
    if (!element) return
    if (hearing === url && !element.paused) {
      element.pause()
      return
    }
    element.src = url
    element.currentTime = 0
    element.play().catch(() => {})
  }

  const hear = (url: string) => {
    discardWord()
    setPicked(null)
    play(url)
  }

  const quiet = () => {
    setFailure(null)
    stop()
    silenceWord()
    mineRef.current?.pause()
  }

  const silenceAll = () => {
    discardWord()
    setPicked(null)
    quiet()
  }

  const word = state?.word ?? ""
  const markHeard = useCallback(
    (sentence: string) => update(current => (current.word === word ? heard(current, sentence) : current)),
    [update, word],
  )

  if (!state) return null
  const entry = state.words.find(candidate => candidate.word === state.word)
  if (!entry) return null
  const current = state.done ? null : shown.at(-1)
  const shared: Shared = {
    player,
    speech: {
      speak: spoken => {
        setFailure(null)
        speak(spoken)
      },
      waiting,
    },
    focusWord: state.word,
    picked,
    onPick: (id, index) => {
      discardWord()
      setPicked(index === null ? null : { id, word: index })
    },
    hearing,
    hear,
    busy,
    word: {
      take: wordTake,
      beforeStart: () => {
        quiet()
        pagePlaying().forEach(audio => audio.pause())
      },
      play,
    },
  }
  const others = othersLeft(state)

  return (
    <div className="flex flex-col gap-6 wide:pt-12">
      <audio ref={audioRef} preload="none"></audio>
      <audio
        ref={mineRef}
        preload="none"
        onPlay={event => setHearing(event.currentTarget.getAttribute("src"))}
        onPause={() => setHearing(null)}
        onEnded={() => setHearing(null)}
      ></audio>
      <audio ref={wordRef} preload="none"></audio>
      <p className="text-center text-label text-fg-muted">{formatWeekRange(state.week)}</p>
      <MentorLine>
        {entry.noteZh ? (
          <p lang={LEARNER_LANGUAGE}>
            {entry.word}：{entry.noteZh}
          </p>
        ) : (
          <p>
            {entry.word}: {shadowPhrase(entry.kind, entry.sound)}
          </p>
        )}
        {shown.map((line, index) =>
          line === current ? (
            <CurrentLine
              key={`${state.word}-${lineId(line)}`}
              line={line}
              shared={shared}
              step={index + 1}
              total={entry.lines.length}
              canGoOn={canNext(state)}
              onHeard={markHeard}
              onNext={() => {
                silenceAll()
                update(next)
              }}
              onRecord={silenceAll}
              onBusy={setBusy}
              prefetch={prefetch}
            ></CurrentLine>
          ) : (
            <PastLine key={`${state.word}-${lineId(line)}`} line={line} shared={shared}></PastLine>
          ),
        )}
      </MentorLine>
      {state.done && (
        <MentorLine>
          <p>Done with this one. Keep going?</p>
          {!state.ended && (
            <div className="flex flex-wrap gap-2">
              {others.map(other => (
                <Button
                  key={other}
                  variant="secondary"
                  size="sm"
                  className="max-w-full min-w-0"
                  onClick={() => {
                    silenceAll()
                    chooseShadowWord(other)
                  }}
                >
                  <Mic aria-hidden="true" className="size-4"></Mic>
                  <span className="min-w-0 truncate">{other}</span>
                </Button>
              ))}
              <Button variant="secondary" size="sm" onClick={enoughShadow}>
                That’s enough
              </Button>
            </div>
          )}
        </MentorLine>
      )}
      {state.ended && (
        <MentorLine>
          <p>Nice work today.</p>
        </MentorLine>
      )}
      {(error ?? failure) && <p className="text-meta text-fg-muted">{error ?? failure}</p>}
      <div ref={end}></div>
    </div>
  )
}

export default ShadowPractice
