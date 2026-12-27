"use client"

import { Drawer } from "@base-ui/react/drawer"
import { Toast } from "@base-ui/react/toast"
import clsx from "clsx"
import { AudioLines, Copy, Ear, ListChecks, Pause, RotateCcw, TextPen, X } from "lucide-react"

import { type RefObject, useCallback, useEffect, useRef, useState } from "react"

import { NoticeBoundary } from "@/components/Boundary"
import MentorDialog, { type MorphStart } from "@/components/MentorDialog"
import SentencePlay from "@/components/SentencePlay"
import ShadowLevel from "@/components/ShadowLevel"
import { HINT_SELECTOR, ShadowLine } from "@/components/ShadowLine"
import { ShadowMic } from "@/components/ShadowLine/ShadowMic"
import { renderParts } from "@/components/caption-parts"
import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { useMayBeSignedIn, useMe } from "@/hooks/use-me"
import { type SentenceSource, useSentencePlayer } from "@/hooks/use-sentence-playback"
import { useShadowRecorder } from "@/hooks/use-shadow-recorder"
import { useWordAudio } from "@/hooks/use-word-audio"
import { useWordTake } from "@/hooks/use-word-take"
import { timedCaption } from "@/lib/caption-words"
import { crashSwitch } from "@/lib/crash-switch"
import { sentenceHref } from "@/lib/episode-intent"
import { caption } from "@/lib/fonts"
import { type TranscriptSegment } from "@/lib/sentence-audio"
import { shadowParts } from "@/lib/shadow-caption"
import { createShadowKept, litShown } from "@/lib/shadow-kept"
import { signInHref as signInHrefFor } from "@/lib/sign-in-href"
import { swallowPress } from "@/lib/swallow-press"
import { authStateOf, useUnits } from "@/lib/units-sync"
import { formatClock, transToSeconds } from "@/utils"

import { LEARNER_LANGUAGE } from "../../../../../../shared/language.ts"
import { type EpisodeNotes, type NoteFlow } from "../episode-notes"

interface SentenceDrawerProps {
  open: boolean
  slug: string
  line: number
  segment: TranscriptSegment | undefined
  occurrence: number
  episodeName: string
  before: string[]
  after: string[]
  offsets: number[] | undefined
  audioURL: string
  episodeAudioRef: RefObject<HTMLAudioElement | null>
  pausedEpisodeRef: RefObject<boolean>
  pausedForMentorRef: RefObject<boolean>
  actionsRef: RefObject<Drawer.Root.Actions | null>
  notes: EpisodeNotes
  flow: NoteFlow
  onClose: () => void
}

const KEEPS_OPEN = `[data-sentence-drawer-trigger], [data-toaster], [data-mentor-dialog], [data-mentor-panel], [data-mentor-panel-popup], [data-mentor-launcher-area], ${HINT_SELECTOR}`

const SentenceDrawer = ({
  open,
  slug,
  line,
  segment,
  occurrence,
  episodeName,
  before,
  after,
  offsets,
  audioURL,
  episodeAudioRef,
  pausedEpisodeRef,
  pausedForMentorRef,
  actionsRef,
  notes,
  flow,
  onClose,
}: SentenceDrawerProps) => {
  crashSwitch("drawer")
  const [mentorLine, setMentorLine] = useState<number | null>(null)
  const [morphStart, setMorphStart] = useState<MorphStart | null>(null)
  const handedOff = mentorLine === line
  const mentorOpen = open && handedOff
  const toast = Toast.useToastManager()
  const addToast = toast.add
  const playbackFailed = useCallback(
    (description: string) => addToast({ id: "sentence-playback", description }),
    [addToast],
  )
  const shadowFailed = useCallback((description: string) => addToast({ id: "shadow", description }), [addToast])
  const wordFailed = useCallback((description: string) => addToast({ id: "shadow-word", description }), [addToast])
  const { audioRef, playingId, isPaused, loadingId, elapsedMs, toggle, restart, stop, release } = useSentencePlayer({
    onError: playbackFailed,
  })

  const id = String(line)
  const owns = playingId === id
  const sounding = owns && !isPaused
  const source: SentenceSource | null = segment
    ? {
        audioURL,
        startSeconds: transToSeconds(segment.startTime),
        endSeconds: transToSeconds(segment.endTime),
        offsets,
      }
    : null
  const unitsReach = useUnits().reach
  const me = useMe()
  const signedOut = me.status === "signed-out" || authStateOf(unitsReach) === "signed-out"
  const mayNote = useMayBeSignedIn() && !signedOut
  const shadowing = !signedOut && me.status === "signed-in"
  const [kept] = useState(createShadowKept)
  const mineRef = useRef<HTMLAudioElement | null>(null)
  const [hearing, setHearing] = useState<string | null>(null)
  const shadow = useShadowRecorder({
    slug,
    line,
    sentence: segment?.text ?? "",
    kept,
    onError: shadowFailed,
  })
  const wordTake = useWordTake(kept)
  const { audioRef: wordRef, prefetch, speak, silence: silenceWord, waiting } = useWordAudio({ onError: wordFailed })
  const [pick, setPick] = useState<{ line: number; word: number } | null>(null)
  const picked = pick?.line === line ? pick.word : null
  const unpick = () => {
    wordTake.discard()
    setPick(null)
  }
  const recording = shadow.state.phase === "starting" || shadow.state.phase === "recording"
  const wordBusy = wordTake.busy
  const listening = shadow.state.phase === "recording" || shadow.state.phase === "scoring"
  const result = recording || shadow.state.phase === "scoring" ? null : shadow.result
  const timed = segment && owns && elapsedMs !== null ? timedCaption(segment.text, offsets, elapsedMs) : null
  const judged =
    segment && result
      ? shadowParts({
          text: segment.text,
          lit: litShown(result.lit, result.words, null),
          offsets: null,
          elapsedMs: null,
          picked: null,
        })
      : null
  const plainSentence = timed
    ? renderParts(timed)
    : judged
      ? judged.map((part, i) =>
          part.dim ? (
            <span key={i} className="text-fg-faint">
              {part.text}
            </span>
          ) : (
            part.text
          ),
        )
      : segment?.text
  const sentence = segment ? (
    <ShadowLine
      text={segment.text}
      lit={result?.lit ?? null}
      hints={result?.hints ?? null}
      offsets={offsets}
      elapsedMs={owns ? elapsedMs : null}
      picked={picked}
      onPick={word => {
        wordTake.discard()
        setPick(word === null ? null : { line, word })
      }}
      speech={{ speak, waiting }}
      practice={
        shadowing && result
          ? {
              wordTake,
              slug,
              sentence: segment.text,
              take: result,
              hearing,
              hear: url => hear(url),
              beforeStart: () => silenceAll(),
            }
          : undefined
      }
    ></ShadowLine>
  ) : null
  const signInHref = signInHrefFor(
    segment ? sentenceHref(slug, segment.text, occurrence, { resume: true }) : `/podcasts/${slug}`,
  )
  const popup = useRef<HTMLDivElement | null>(null)

  const lineOwner = notes.owners[line] ?? null

  const press = () => {
    if (source) toggle(id, async () => source)
  }

  const replay = () => {
    if (source) restart(id, async () => source)
  }

  const hear = (url: string) => {
    const element = mineRef.current
    if (!element) return
    if (!element.paused && element.getAttribute("src") === url) {
      element.pause()
      return
    }
    stop()
    silenceWord()
    if (element.getAttribute("src") !== url) element.src = url
    element.currentTime = 0
    element.play().catch(() => {})
  }

  const hearMine = () => {
    unpick()
    if (shadow.mine) hear(shadow.mine)
  }

  const silenceAll = () => {
    stop()
    silenceWord()
    mineRef.current?.pause()
    const episode = episodeAudioRef.current
    if (episode && !episode.paused) {
      pausedEpisodeRef.current = true
      episode.pause()
    }
  }

  const copy = () => {
    if (!segment) return
    navigator.clipboard.writeText(segment.text).then(
      () => toast.add({ description: "Copied", timeout: 2000 }),
      () => toast.add({ description: "Couldn’t copy this line." }),
    )
  }

  const explain = () => {
    unpick()
    const rect = popup.current?.getBoundingClientRect()
    setMorphStart(rect ? { top: rect.top, height: rect.height } : null)
    setMentorLine(line)
    const episode = episodeAudioRef.current
    if (!episode || episode.paused) return
    pausedForMentorRef.current = true
    episode.pause()
  }

  const resumeEpisode = () => {
    episodeAudioRef.current?.play().catch(() => {})
  }

  const noteThisLine = () => {
    unpick()
    pausedEpisodeRef.current = false
    episodeAudioRef.current?.pause()
    actionsRef.current?.close()
    flow.beginSelecting(line)
  }

  const startShadow = () => {
    unpick()
    silenceAll()
    void shadow.start()
  }

  const pressMic = () => {
    if (shadow.state.phase === "recording") void shadow.finish()
    else if (shadow.state.phase === "starting") shadow.discard()
    else if (shadow.state.phase !== "scoring") startShadow()
  }

  const close = () => {
    unpick()
    shadow.discard({ keepScoring: true })
    release()
    if (pausedEpisodeRef.current) resumeEpisode()
    pausedEpisodeRef.current = false
    onClose()
  }

  const closeFromMentor = () => {
    unpick()
    shadow.discard({ keepScoring: true })
    release()
    if (pausedForMentorRef.current || pausedEpisodeRef.current) resumeEpisode()
    pausedForMentorRef.current = false
    pausedEpisodeRef.current = false
    onClose()
  }

  const focusCaption = () => {
    document
      .querySelector<HTMLElement>(`[data-sentence-drawer-trigger][data-line="${line}"]`)
      ?.focus({ preventScroll: true })
    return false
  }

  useEffect(() => stop, [line, stop])

  const discardShadow = shadow.discard
  const discardWord = wordTake.discard
  const discardWordRecording = wordTake.discardRecording
  useEffect(() => discardWord, [line, discardWord])
  const mine = shadow.mine
  useEffect(() => {
    const element = mineRef.current
    if (!element || mine) return
    element.pause()
    if (!element.hasAttribute("src")) return
    element.removeAttribute("src")
    element.load()
  }, [mine])

  useEffect(() => () => discardShadow({ keepScoring: true }), [line, discardShadow])

  useEffect(() => {
    mineRef.current?.pause()
    silenceWord()
  }, [line, silenceWord])

  const scored = shadow.result
  useEffect(() => {
    if (scored) prefetch(scored.hints)
  }, [scored, prefetch])

  useEffect(() => () => kept.clear().forEach(url => URL.revokeObjectURL(url)), [kept])

  useEffect(() => {
    if (!open) return
    const episode = episodeAudioRef.current
    if (!episode || episode.paused) return
    pausedEpisodeRef.current = true
    episode.pause()
  }, [open, episodeAudioRef, pausedEpisodeRef])

  const discardRecording = shadow.discardRecording
  useEffect(() => {
    const own = audioRef.current
    const episode = episodeAudioRef.current
    if (!own || !episode) return
    const word = wordRef.current
    const pauseEpisode = () => {
      mineRef.current?.pause()
      word?.pause()
      if (episode.paused || !own.hasAttribute("src")) return
      pausedEpisodeRef.current = true
      episode.pause()
    }
    const holdEpisode = () => {
      word?.pause()
      if (episode.paused) return
      pausedEpisodeRef.current = true
      episode.pause()
    }
    const yieldToEpisode = () => {
      pausedEpisodeRef.current = false
      mineRef.current?.pause()
      word?.pause()
      release()
      discardRecording()
      discardWordRecording()
    }
    const speakWord = () => {
      mineRef.current?.pause()
      stop()
      if (episode.paused) return
      pausedEpisodeRef.current = true
      episode.pause()
    }
    const take = mineRef.current
    own.addEventListener("play", pauseEpisode)
    take?.addEventListener("play", holdEpisode)
    word?.addEventListener("play", speakWord)
    episode.addEventListener("play", yieldToEpisode)
    return () => {
      own.removeEventListener("play", pauseEpisode)
      take?.removeEventListener("play", holdEpisode)
      word?.removeEventListener("play", speakWord)
      episode.removeEventListener("play", yieldToEpisode)
    }
  }, [audioRef, episodeAudioRef, pausedEpisodeRef, release, discardRecording, discardWordRecording, wordRef, stop])

  return (
    <>
      <audio ref={audioRef} preload="none"></audio>
      <audio
        ref={mineRef}
        preload="none"
        onPlay={event => setHearing(event.currentTarget.getAttribute("src"))}
        onPause={() => setHearing(null)}
        onEnded={() => setHearing(null)}
      ></audio>
      <audio ref={wordRef} preload="none"></audio>
      <Drawer.Root
        open={open}
        actionsRef={actionsRef}
        onOpenChange={(next, { reason, event }) => {
          if (next || reason === "focus-out") return
          if (reason === "outside-press") {
            if (event.target instanceof Element && event.target.closest(KEEPS_OPEN)) return
            swallowPress(event)
          }
          close()
        }}
        onOpenChangeComplete={next => {
          if (next) return
          setMentorLine(null)
        }}
        modal={false}
        swipeDirection="down"
      >
        <Drawer.Portal>
          <Drawer.Viewport className="pointer-events-none fixed inset-0 z-sheet flex items-end justify-center px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer md:px-0 md:pb-6 md:mentor-open:right-108 wide:mentor-open:right-(--mentor-w)">
            <Drawer.Popup
              ref={popup}
              initialFocus={false}
              finalFocus={false}
              className={clsx(
                "pointer-events-auto relative max-h-[85dvh] w-full rounded-panel border border-fg/10 bg-panel px-6 pt-2 pb-3 text-fg-soft outline-hidden transform-[translateY(var(--drawer-swipe-movement-y))] transition-transform duration-450 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:transform-[translateY(calc(100%+3rem))] data-starting-style:transform-[translateY(calc(100%+3rem))] data-swiping:select-none md:w-[min(72rem,calc(100%-3rem))] md:px-8",
                "overflow-y-auto",
                handedOff && "invisible",
              )}
            >
              <Drawer.Content className="flex flex-col">
                <div className="flex flex-col">
                  <div className="-mr-3 flex h-11 items-center gap-2 font-num text-meta text-fg-muted">
                    <AudioLines className="size-4" aria-hidden="true" />
                    {segment && <span>{formatClock(transToSeconds(segment.startTime))}</span>}
                    <Button
                      render={<Drawer.Close></Drawer.Close>}
                      variant="icon"
                      aria-label="Close"
                      className="ml-auto shrink-0"
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </div>

                  {segment && source && (
                    <>
                      <div className="mx-auto flex w-full max-w-4xl items-start gap-3 pt-1">
                        {shadow.state.phase === "recording" ? (
                          <ShadowLevel analyser={shadow.analyser}></ShadowLevel>
                        ) : (
                          <div data-keeps-hint="" className="contents">
                            <SentencePlay
                              sounding={sounding}
                              loading={loadingId === id}
                              disabled={wordBusy}
                              onPress={press}
                            ></SentencePlay>
                          </div>
                        )}
                        <div className="flex min-w-0 flex-col gap-2">
                          <Drawer.Title
                            className={clsx(caption.className, "text-caption", listening ? "text-fg-faint" : "text-fg")}
                          >
                            {sentence}
                          </Drawer.Title>
                          {segment.zh && (
                            <Drawer.Description lang={LEARNER_LANGUAGE} className="text-lead text-fg-muted">
                              {segment.zh}
                            </Drawer.Description>
                          )}
                        </div>
                      </div>

                      <div className="mt-6 border-t border-fg/10"></div>
                      <div className="mt-3 -ml-3 flex flex-wrap items-center">
                        <Button
                          variant="icon"
                          aria-label="Copy this sentence"
                          className="shrink-0"
                          disabled={recording}
                          onClick={copy}
                        >
                          <Copy className="size-4" aria-hidden="true" />
                        </Button>
                        {mayNote && (
                          <Button
                            variant="icon"
                            aria-label={lineOwner ? "Open this note" : "Save as note"}
                            className="shrink-0"
                            disabled={recording || notes.reach !== "ok"}
                            onClick={noteThisLine}
                          >
                            {lineOwner ? (
                              <TextPen className="size-4" aria-hidden="true" />
                            ) : (
                              <ListChecks className="size-4" aria-hidden="true" />
                            )}
                          </Button>
                        )}
                        <Button
                          variant="icon"
                          aria-label="Replay this sentence"
                          data-keeps-hint=""
                          className="shrink-0"
                          disabled={recording || wordBusy}
                          onClick={replay}
                        >
                          <RotateCcw className="size-4" aria-hidden="true" />
                        </Button>
                        {signedOut ? (
                          <>
                            <div className="flex-1"></div>
                            <Button render={<a href={signInHref} />}>
                              <MentorIcon className="size-4"></MentorIcon>
                              Sign in to explain
                            </Button>
                          </>
                        ) : (
                          <div
                            className={clsx("flex flex-1 items-center", shadowing && "max-md:basis-full md:contents")}
                          >
                            {shadowing && (
                              <div className="flex items-center gap-1">
                                <ShadowMic state={shadow.state} onPress={pressMic}></ShadowMic>
                                {shadow.mine && !recording && shadow.state.phase !== "scoring" && (
                                  <Button
                                    variant="icon"
                                    aria-label={
                                      hearing !== null && hearing === shadow.mine
                                        ? "Stop your recording"
                                        : "Play your recording"
                                    }
                                    className="shrink-0"
                                    onClick={hearMine}
                                  >
                                    {hearing !== null && hearing === shadow.mine ? (
                                      <Pause className="size-4" aria-hidden="true" />
                                    ) : (
                                      <Ear className="size-4" aria-hidden="true" />
                                    )}
                                  </Button>
                                )}
                              </div>
                            )}
                            <div className="flex-1"></div>
                            <Button aria-haspopup="dialog" disabled={recording} onClick={explain}>
                              <MentorIcon className="size-4"></MentorIcon>
                              Explain
                            </Button>
                          </div>
                        )}
                      </div>

                      <NoticeBoundary message="This line couldn’t open." onCaught={closeFromMentor} retry={false}>
                        <MentorDialog
                          open={mentorOpen}
                          onClose={closeFromMentor}
                          morphStart={morphStart}
                          finalFocus={focusCaption}
                          slug={slug}
                          episodeName={episodeName}
                          sentenceText={segment.text}
                          sentence={plainSentence}
                          sentenceZh={segment.zh ?? null}
                          before={before}
                          after={after}
                          sounding={sounding}
                          loading={loadingId === id}
                          onPress={press}
                          signInHref={signInHref}
                        ></MentorDialog>
                      </NoticeBoundary>
                    </>
                  )}
                </div>
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </>
  )
}

export default SentenceDrawer
