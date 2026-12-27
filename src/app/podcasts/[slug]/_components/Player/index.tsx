"use client"

import { type Drawer } from "@base-ui/react/drawer"
import { Menu } from "@base-ui/react/menu"
import { Popover } from "@base-ui/react/popover"
import { Toast } from "@base-ui/react/toast"
import { useQueryClient } from "@tanstack/react-query"
import clsx from "clsx"
import {
  Bookmark,
  CircleCheck,
  CircleCheckBig,
  ListChecks,
  Loader2,
  Pause,
  PencilSparkles,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react"

import {
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react"

import { NoticeBoundary } from "@/components/Boundary"
import { ChromeBar } from "@/components/ChromeFrame"
import { CONFIRM_POPUP_CLASS } from "@/components/ConfirmPopup"
import CountdownMenu, { MENU_ITEM_CLASS, MENU_POPUP_CLASS } from "@/components/CountdownMenu"
import { Button } from "@/components/ui/button"
import { MoreDots } from "@/components/ui/more-dots"
import { Slider } from "@/components/ui/slider"
import { useMayBeSignedIn } from "@/hooks/use-me"
import { crashSwitch } from "@/lib/crash-switch"
import { pausedClause, pausedUntilOfError } from "@/lib/db-paused"
import { LINK_VISIT_ENTRY, readEntry, replaceAddress, writeEntry } from "@/lib/entry-state"
import { completionFor, crossedSpokenEnd, stoppedPastSpokenEnd } from "@/lib/episode-completions"
import {
  completionForSlug,
  completionsView,
  pullCompletions,
  useCompletions,
  useMarkFinished,
  useUnmarkFinished,
} from "@/lib/episode-completions-sync"
import { type EpisodeIntent, arrivesByLink, episodeIntent, occurrenceAt } from "@/lib/episode-intent"
import {
  linkVisitPosition,
  resumeCorrection,
  resumePosition,
  shouldApplyResume,
  shouldWrite,
} from "@/lib/episode-progress"
import { hasLoadedProgress, progressFor, progressView, pullProgress, saveProgress } from "@/lib/episode-progress-sync"
import { display } from "@/lib/fonts"
import {
  IDLE_METER,
  drainMeter,
  formatListenedDay,
  meteredSeconds,
  refundMeter,
  shouldSendListening,
  startMeter,
  stopMeter,
} from "@/lib/listening"
import { saveListening } from "@/lib/listening-sync"
import { canSeekNow, reloadsOnError, transportSpins } from "@/lib/media-seek"
import { spotAt } from "@/lib/mentor-page-context"
import { reachOf as reachOfError } from "@/lib/pull"
import { forgetRecentSentence } from "@/lib/recent-searches"
import { type TranscriptSegment, findArrival } from "@/lib/sentence-audio"
import { signInHref } from "@/lib/sign-in-href"
import { usePodcastStore } from "@/providers/podcast-store-provider"
import { arrivalSearch } from "@/stores/episode-navigation"
import { useMentorPanel } from "@/stores/mentor-panel"
import { usePageContext } from "@/stores/page-context"
import { type PodcastStore } from "@/stores/podcast"
import { formatClock, transToSeconds } from "@/utils"

import SentenceDrawer from "../SentenceDrawer"
import { type EpisodeNotes, type NoteFlow, useSaveLinesButton } from "../episode-notes"

/** MediaError.code → readable text. Literal codes avoid referencing the browser global during SSR. */
const MEDIA_ERROR_MESSAGE: Record<number, string> = {
  1: "Playback aborted",
  2: "Network error while loading audio",
  3: "Audio could not be decoded",
  4: "Audio source could not be loaded",
}

export interface PlayerRef {
  /** Move the playhead only, and only while playing; leave the play/pause state untouched. */
  jumpToTime: (time: string) => void
  /** Move the playhead and start playing. */
  playFromTime: (time: string) => void
  /**
   * Where the playhead is *now*: a seek still waiting for the audio to accept it, else the media
   * element's own clock.
   *
   * The only reader that needs this is word-level highlighting, and it needs it because `progress`
   * is written by `timeupdate` — ~4/sec, so up to 250ms stale against a median word of 300ms. A
   * word would light up to most of the way through itself. Everything coarser than a word keeps
   * using `progress`; do not reach for this to avoid a re-render somewhere else.
   */
  currentTime: () => number
}

interface PlayerProps {
  ref: Ref<PlayerRef>
  slug: string
  name: string
  audioSource: string
  duration: number
  transcriptSegments: TranscriptSegment[]
  wordOffsets: (number[] | null)[]
  drawerActionsRef: RefObject<Drawer.Root.Actions | null>
  notes: EpisodeNotes
  flow: NoteFlow
}

const dropSentenceParams = (slug: string) => {
  const url = new URL(window.location.href)
  const params = ["sentence", "from", "n", "resume"]
  if (url.pathname !== `/podcasts/${slug}` || !params.some(param => url.searchParams.has(param))) return
  for (const param of params) url.searchParams.delete(param)
  replaceAddress(url.toString())
}

const LINK_VISIT_WRITE_MS = 1_000

const rememberLinkVisit = (slug: string, position: number) => {
  if (window.location.pathname !== `/podcasts/${slug}`) return
  writeEntry(LINK_VISIT_ENTRY, { slug, position })
}

const spokenEndOf = (segments: TranscriptSegment[]) => {
  for (let index = segments.length - 1; index >= 0; index--) {
    if (segments[index].text?.trim()) return transToSeconds(segments[index].endTime)
  }
  return null
}

const Player = ({
  ref,
  slug,
  name,
  duration,
  transcriptSegments,
  audioSource,
  wordOffsets,
  drawerActionsRef,
  notes,
  flow,
}: PlayerProps) => {
  crashSwitch("episode")
  const {
    progress,
    lineIndex,
    changeProgress,
    changeLineIndex,
    drawerOpen,
    drawerLine,
    closeDrawer,
    noting,
    requestFollow,
  } = usePodcastStore<PodcastStore>()
  const selecting = noting !== null
  const saveLinesButton = useSaveLinesButton(slug, notes, noting)

  const toast = Toast.useToastManager()
  const queryClient = useQueryClient()

  const accountControls = useMayBeSignedIn()
  const completions = useCompletions()
  const completion = completionFor(completions.rows, slug)
  const mark = useMarkFinished()
  const unmark = useUnmarkFinished()
  const isMarking = mark.isPending
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmShown, setConfirmShown] = useState(false)
  const [finishDay, setFinishDay] = useState("")
  const showUnmarkMenu = Boolean(completion) && !confirmShown
  const unmarkTriggerRef = useRef<HTMLButtonElement>(null)
  const finishTriggerRef = useRef<HTMLButtonElement>(null)
  const [finishMenuOpen, setFinishMenuOpen] = useState(false)
  const choseFinishRef = useRef(false)
  const focusUnmarkTriggerRef = useRef(false)
  const askedFinishRef = useRef(false)
  const pendingFinishRef = useRef(false)
  const autoOpenedRef = useRef(false)

  useEffect(() => {
    if (!showUnmarkMenu || !focusUnmarkTriggerRef.current) return
    focusUnmarkTriggerRef.current = false
    unmarkTriggerRef.current?.focus()
  }, [showUnmarkMenu])

  const handleMarkFinished = () => {
    if (isMarking || completion) return
    focusUnmarkTriggerRef.current = !autoOpenedRef.current

    const showNow = completionsPull !== "signed-out"
    const marking = mark.mutateAsync(slug)
    const marked = showNow
      ? toast.add({
          description: "Marked as finished.",
          timeout: 5000,
        })
      : null

    void marking.catch((error: unknown) => {
      focusUnmarkTriggerRef.current = false
      if (marked) toast.close(marked)
      const reach = reachOfError(error)
      toast.add({
        description:
          reach === "signed-out"
            ? "Sign in to mark episodes finished. Listening, captions and translations don't need it."
            : reach === "paused"
              ? `${pausedClause(pausedUntilOfError(error))}, so this isn’t marked finished. Nothing else was affected.`
              : "Couldn't reach the server, so this isn't marked finished. Nothing else was affected.",
        timeout: 8000,
        ...(reach === "signed-out"
          ? {
              actionProps: {
                children: "Sign in",
                onClick: () => window.location.assign(signInHref(`/podcasts/${slug}`)),
              },
            }
          : {}),
      })
    })
  }
  const handleUnmarkFinished = () => {
    void unmark.mutateAsync(slug).catch((error: unknown) => {
      const reach = reachOfError(error)
      toast.add({
        description:
          reach === "signed-out"
            ? "Couldn’t unmark this episode. This browser is signed out."
            : reach === "paused"
              ? `Couldn’t unmark this episode. ${pausedClause(pausedUntilOfError(error))}.`
              : "Couldn’t unmark this episode. The server wasn’t reachable.",
        timeout: 8000,
      })
    })
  }

  const spokenEnd = spokenEndOf(transcriptSegments)

  const completionsPull = completions.reach

  const offerFinish = useEffectEvent(() => {
    if (
      askedFinishRef.current ||
      completionForSlug(slug) ||
      isMarking ||
      unmark.isPending ||
      confirmOpen ||
      completionsView().reach !== "ok"
    )
      return
    if (drawerOpen || selecting || finishMenuOpen) {
      pendingFinishRef.current = true
      return
    }
    askedFinishRef.current = true
    autoOpenedRef.current = true
    setFinishDay(formatListenedDay(new Date()))
    setConfirmShown(true)
    setConfirmOpen(true)
  })

  useEffect(() => {
    if (drawerOpen || selecting || finishMenuOpen || !pendingFinishRef.current) return
    pendingFinishRef.current = false
    offerFinish()
  }, [drawerOpen, selecting, finishMenuOpen])

  const checkedArrivalRef = useRef(false)
  useEffect(() => {
    let arrivedAt: { position: number | undefined } | null = null
    const checkArrival = () => {
      if (checkedArrivalRef.current) return
      if (arrivedAt === null && progressView().reach !== null)
        arrivedAt = { position: progressFor(slug)?.positionSeconds }
      if (arrivedAt === null || completionsView().reach === null) return
      checkedArrivalRef.current = true
      if (stoppedPastSpokenEnd(arrivedAt.position, spokenEnd)) offerFinish()
    }
    checkArrival()
    return queryClient.getQueryCache().subscribe(checkArrival)
  }, [queryClient, slug, spokenEnd])

  // transcriptSegments includes empty string, it is impossible to judge the current lineIndex of real transcriptSegments

  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [playbackError, setPlaybackError] = useState<{ message: string; kind: "media" | "play" } | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const wasPlayingRef = useRef(false)
  const pausingForErrorRef = useRef(false)
  const pendingSeekRef = useRef<number | null>(null)
  const hadDataRef = useRef(false)

  const playhead = useCallback(() => pendingSeekRef.current ?? audioRef.current?.currentTime ?? 0, [])

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current
      if (!audio) return
      if (canSeekNow({ paused: audio.paused, hadData: hadDataRef.current })) {
        pendingSeekRef.current = null
        audio.currentTime = seconds
        return
      }
      pendingSeekRef.current = seconds
      changeProgress(seconds)
    },
    [changeProgress],
  )
  const drawerPausedEpisode = useRef(false)
  const drawerPausedForMentor = useRef(false)

  const closeBrokenDrawer = () => {
    if (drawerPausedEpisode.current || drawerPausedForMentor.current) audioRef.current?.play().catch(() => {})
    drawerPausedEpisode.current = false
    drawerPausedForMentor.current = false
    closeDrawer()
  }

  useEffect(
    () =>
      useMentorPanel.subscribe((state, before) => {
        if (!state.open || before.open) return
        drawerPausedEpisode.current = false
        drawerPausedForMentor.current = false
        for (const audio of document.querySelectorAll("audio")) audio.pause()
      }),
    [],
  )

  const playOrReport = (audio: HTMLAudioElement) => {
    audio.play().catch(err => {
      // AbortError is a normal race: another play/pause arrived during the seek. Everything else
      // (NotAllowedError, NotSupportedError…) must surface — swallowing all of them leaves the
      // user with a click that did nothing and no way to tell why.
      if (err?.name !== "AbortError")
        setPlaybackError({ message: `Playback failed (${err?.name ?? "unknown error"})`, kind: "play" })
    })
  }

  useImperativeHandle(ref, () => {
    return {
      // Kept separate from playFromTime on purpose: the captions' gap-skip path reuses this entry
      // point and still fires on sub-second sentence-splitting seams in the older episodes.
      // It must never resume playback for a user who deliberately paused, and while paused it does
      // nothing: the highlight already sits on the next line.
      jumpToTime: time => {
        const audio = audioRef.current
        if (!audio || audio.paused) return
        seekTo(transToSeconds(time))
      },
      playFromTime: time => {
        const audio = audioRef.current!
        seekTo(transToSeconds(time))
        playOrReport(audio)
      },
      // Reading rather than seeking, which is why it is a plain getter: it reports, it never moves
      // anything. Returns 0 before the element exists, which reads as "the very start" and is the
      // right answer for a caller asking how far in we are.
      currentTime: playhead,
    }
  }, [playhead, seekTo])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.readyState >= 2) hadDataRef.current = true

    const applyPending = () => {
      if (pendingSeekRef.current !== null) seekTo(pendingSeekRef.current)
    }
    const onPlay = () => {
      if (!audio.paused) applyPending()
    }
    const onData = () => {
      hadDataRef.current = true
      applyPending()
    }
    const onEmptied = () => {
      hadDataRef.current = false
    }

    audio.addEventListener("play", onPlay)
    audio.addEventListener("loadeddata", onData)
    audio.addEventListener("playing", onData)
    audio.addEventListener("emptied", onEmptied)
    return () => {
      audio.removeEventListener("play", onPlay)
      audio.removeEventListener("loadeddata", onData)
      audio.removeEventListener("playing", onData)
      audio.removeEventListener("emptied", onEmptied)
    }
  }, [seekTo])

  /*
   * Resume where this episode was left, and only when nothing else asked for a position.
   *
   * `?sentence=` wins outright. Following a link into a specific line is an explicit request; a
   * stored position is an assumption, and an assumption must never overrule what someone just
   * clicked. Same rule as everywhere else here: it seeks and does not play.
   *
   * Every failure is silence. Signed out, Neon down, a malformed row — the episode starts at zero,
   * which is exactly where it started before this existed.
   */
  /*
   * `?play=1` — the listen pill on the home page asked for sound, and the intent has to survive a
   * navigation to be honoured here.
   *
   * This does not weaken the rule that a link into an episode is not a request for sound. `?sentence=`
   * and the gap-skip path still seek in silence. What changed is that a control shaped like a play
   * button is a different intent from a link, and it now has a way to say so.
   *
   * iOS may refuse anyway: the gesture happened on the previous page, and user activation does not
   * always carry across a client-side navigation. The catch is the whole handling — the episode is
   * then parked at the right position with the transport ready, which is where a plain link would
   * have left it. A refusal is not an error to report.
   */
  /*
   * An Effect Event rather than a dependency, so the resume effect below depends only on values that
   * cannot change for the life of a page. That effect fires `pullProgress()`, and `Player`
   * re-renders ~4/sec from `timeupdate`.
   */
  const moveCaptionsTo = useEffectEvent((position: number) => changeProgress(position))

  const lastWriteRef = useRef<{ at: number | null; position: number }>({ at: null, position: 0 })

  useEffect(() => {
    let timer = 0
    const onOtherPlay = (event: Event) => {
      const other = event.target
      if (other === audioRef.current || !(other instanceof HTMLMediaElement)) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const audio = audioRef.current
        if (audio && !audio.paused && !other.paused) audio.pause()
      })
    }
    document.addEventListener("play", onOtherPlay, true)
    return () => {
      document.removeEventListener("play", onOtherPlay, true)
      window.clearTimeout(timer)
      timer = 0
    }
  }, [])

  const intentRef = useRef<EpisodeIntent | null>(null)
  const linkVisitRef = useRef(false)
  const resumedAtRef = useRef<number | null>(null)
  const findArrivalSentence = useEffectEvent((intent: EpisodeIntent) => findArrival(transcriptSegments, intent))
  const sayLinkIsStale = useEffectEvent(() =>
    toast.add({ id: "stale-sentence-link", description: "This line has changed since the link was made." }),
  )

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    intentRef.current ??= episodeIntent(arrivalSearch(`/podcasts/${slug}`))
    const intent = intentRef.current
    const reloaded = arrivesByLink(intent) ? null : linkVisitPosition(readEntry(LINK_VISIT_ENTRY), slug)
    linkVisitRef.current = arrivesByLink(intent) || reloaded !== null
    const sentence = findArrivalSentence(intent)
    const jump = sentence?.ok ? sentence : reloaded !== null ? { startSeconds: reloaded } : null
    const stale = sentence !== null && !jump
    if (stale) {
      if (intent.sentence) forgetRecentSentence(slug, intent.sentence, intent.n)
      dropSentenceParams(slug)
    }

    let cancelled = false
    let arrived = false
    let aimed: number | null = null
    let landed = false
    let placed: number | null = null

    const place = (position: number) => {
      seekTo(position)
      placed = position
      resumedAtRef.current = position
      landed = true
      lastWriteRef.current = { at: Date.now(), position }
      if (linkVisitRef.current) rememberLinkVisit(slug, position)
      moveCaptionsTo(position)
      if (jump) dropSentenceParams(slug)
    }

    const aim = (position: number | null) => {
      if (position === null) return
      moveCaptionsTo(position)
      if (cancelled || (!jump && !shouldApplyResume(playhead(), resumedAtRef.current))) return
      place(position)
    }

    const cleanup = () => {
      cancelled = true
      if (placed !== null && pendingSeekRef.current === placed) pendingSeekRef.current = null
    }

    if (jump) {
      aim(jump.startSeconds)
      void Promise.all([pullProgress(), pullCompletions()])
      return cleanup
    }

    if (stale && arrivesByLink(intent)) {
      sayLinkIsStale()
      void Promise.all([pullProgress(), pullCompletions()])
      return cleanup
    }

    const stored = () => resumePosition(progressFor(slug), completionForSlug(slug))

    const arrive = () => {
      if (cancelled || arrived) return
      arrived = true
      aimed = stored()
      aim(aimed)
      if (intent.play && audio.paused) void audio.play().catch(() => {})
    }

    const correct = () => {
      if (cancelled) return
      if (!arrived) return arrive()
      if (progressView().reach !== "ok") return
      const correction = resumeCorrection({ aimed, server: stored(), currentTime: playhead(), landed })
      if (!correction) return
      aimed = correction.seekTo
      if (!landed) {
        if (correction.seekTo === null) moveCaptionsTo(playhead())
        aim(correction.seekTo)
      } else place(correction.seekTo ?? 0)
    }

    const settled = () => progressView().settled && completionsView().settled
    const unsubscribe = settled()
      ? () => {}
      : queryClient.getQueryCache().subscribe(() => {
          if (settled()) arrive()
        })
    if (settled()) arrive()

    void Promise.all([pullProgress(), pullCompletions()]).then(correct)

    return () => {
      cleanup()
      unsubscribe()
    }
  }, [queryClient, slug, playhead, seekTo])

  /*
   * Store the position while playing, and at the moments it is most likely to be lost.
   *
   * `timeupdate` fires ~4/sec, so `shouldWrite` throttles to one request per 15s; without it a
   * 30-minute episode would be ~14,000 writes against a plan whose whole design is to keep the
   * compute asleep. Pausing, hiding the tab and unmounting force a write past the interval, because
   * those are exactly when the last few seconds would otherwise be dropped.
   *
   * `visibilitychange` rather than `unload`: on iOS — the primary device — backgrounding an app
   * often never fires `unload` at all, and `pagehide` is unreliable. `saveProgress` uses `keepalive`
   * so the request outlives the page.
   */
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    let linkVisitWrittenAt = 0
    const write = (force = false) => {
      if (pendingSeekRef.current === null && !hadDataRef.current && audio.currentTime === 0) return
      const positionSeconds = pendingSeekRef.current ?? audio.currentTime
      if (linkVisitRef.current && (force || Date.now() - linkVisitWrittenAt >= LINK_VISIT_WRITE_MS)) {
        linkVisitWrittenAt = Date.now()
        rememberLinkVisit(slug, positionSeconds)
      }
      if (!hasLoadedProgress()) return
      const last = lastWriteRef.current
      if (
        !shouldWrite({
          now: Date.now(),
          positionSeconds,
          lastWriteAt: last.at,
          lastWritePosition: last.position,
          force,
          arrivedByLink: linkVisitRef.current,
        })
      )
        return
      lastWriteRef.current = { at: Date.now(), position: positionSeconds }
      void saveProgress({
        slug,
        positionSeconds,
        durationSeconds: Number.isFinite(audio.duration) ? audio.duration : (duration ?? null),
      })
    }

    const onTimeUpdate = () => write()
    const onPause = () => write(true)
    const onHide = () => {
      if (document.visibilityState === "hidden") write(true)
    }

    audio.addEventListener("timeupdate", onTimeUpdate)
    audio.addEventListener("pause", onPause)
    audio.addEventListener("ended", onPause)
    document.addEventListener("visibilitychange", onHide)

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate)
      audio.removeEventListener("pause", onPause)
      audio.removeEventListener("ended", onPause)
      document.removeEventListener("visibilitychange", onHide)
      // Leaving the episode is the most common way to stop listening, and the easiest to lose.
      write(true)
    }
  }, [slug, duration])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    let alive = true
    let meter = IDLE_METER
    let lastSentAt = performance.now()
    if (!audio.paused && !audio.ended && audio.readyState >= 3) meter = startMeter(meter, lastSentAt)

    const send = (now: number, force: boolean) => {
      if (!shouldSendListening({ now, seconds: meteredSeconds(meter, now), lastSentAt, force })) return
      const drained = drainMeter(meter, now)
      meter = drained.meter
      lastSentAt = now
      void saveListening(slug, drained.seconds).then(outcome => {
        if (alive && outcome === "unreachable") meter = refundMeter(meter, drained.seconds)
      })
    }

    const onPlaying = (event: Event) => {
      meter = startMeter(meter, event.timeStamp)
    }
    const onStall = (event: Event) => {
      meter = stopMeter(meter, event.timeStamp)
    }
    const onStop = (event: Event) => {
      meter = stopMeter(meter, event.timeStamp)
      send(event.timeStamp, true)
    }
    const onTimeUpdate = (event: Event) => send(event.timeStamp, false)
    const onHide = () => {
      if (document.visibilityState === "hidden") send(performance.now(), true)
    }

    audio.addEventListener("playing", onPlaying)
    audio.addEventListener("waiting", onStall)
    audio.addEventListener("error", onStall)
    audio.addEventListener("pause", onStop)
    audio.addEventListener("ended", onStop)
    audio.addEventListener("timeupdate", onTimeUpdate)
    document.addEventListener("visibilitychange", onHide)

    return () => {
      audio.removeEventListener("playing", onPlaying)
      audio.removeEventListener("waiting", onStall)
      audio.removeEventListener("error", onStall)
      audio.removeEventListener("pause", onStop)
      audio.removeEventListener("ended", onStop)
      audio.removeEventListener("timeupdate", onTimeUpdate)
      document.removeEventListener("visibilitychange", onHide)
      send(performance.now(), true)
      alive = false
    }
  }, [slug])

  const lastDecodeReloadRef = useRef<number | null>(null)

  const reload = () => {
    const audio = audioRef.current!
    const position = playhead()
    setPlaybackError(null)
    hadDataRef.current = false
    audio.load()
    if (position > 0) seekTo(position)
  }

  const recoverFromDecodeError = useEffectEvent(() => {
    const audio = audioRef.current
    if (!audio) return false
    const now = performance.now()
    if (!reloadsOnError({ code: audio.error?.code, now, lastReloadAt: lastDecodeReloadRef.current })) return false
    lastDecodeReloadRef.current = now
    const resume = !audio.paused || wasPlayingRef.current
    wasPlayingRef.current = resume
    reload()
    if (resume) audio.play().catch(() => {})
    return true
  })

  const retry = () => {
    const audio = audioRef.current!
    const wantsPlay = playbackError?.kind === "play"
    if (wantsPlay && !audio.error) {
      setPlaybackError(null)
      playOrReport(audio)
      return
    }
    const resume = wantsPlay || wasPlayingRef.current
    wasPlayingRef.current = resume
    reload()
    if (resume) audio.play().catch(() => {})
  }

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    let waiting = false
    const sync = () => setIsBuffering(transportSpins({ paused: audio.paused, readyState: audio.readyState, waiting }))

    const handleTimeUpdate = () => {
      changeProgress(playhead())
    }

    const handlePlay = () => {
      setIsPlaying(true)
      sync()
    }
    const handlePause = () => {
      if (pausingForErrorRef.current) pausingForErrorRef.current = false
      else if (!audio.error) wasPlayingRef.current = false
      setIsPlaying(false)
      sync()
    }
    const handleWaiting = () => {
      waiting = true
      sync()
    }
    const handlePlaying = () => {
      waiting = false
      wasPlayingRef.current = false
      setPlaybackError(null)
      sync()
    }
    const handleCanPlay = () => {
      setPlaybackError(current => (current?.kind === "media" ? null : current))
      sync()
    }
    const handleEmptied = () => {
      waiting = false
      setIsPlaying(!audio.paused)
      sync()
    }
    const handleError = () => {
      if (recoverFromDecodeError()) return
      if (!audio.paused) {
        wasPlayingRef.current = true
        pausingForErrorRef.current = true
        audio.pause()
      }
      setIsBuffering(false)
      setPlaybackError({
        message: MEDIA_ERROR_MESSAGE[audio.error?.code ?? 0] ?? "Audio failed to load",
        kind: "media",
      })
    }

    const syncing = ["loadeddata", "seeked", "ended"] as const

    audio.addEventListener("timeupdate", handleTimeUpdate)
    audio.addEventListener("play", handlePlay)
    audio.addEventListener("pause", handlePause)
    audio.addEventListener("waiting", handleWaiting)
    audio.addEventListener("playing", handlePlaying)
    audio.addEventListener("canplay", handleCanPlay)
    audio.addEventListener("emptied", handleEmptied)
    audio.addEventListener("error", handleError)
    for (const type of syncing) audio.addEventListener(type, sync)

    if (audio.error) handleError()
    else sync()

    return () => {
      audio.removeEventListener("timeupdate", handleTimeUpdate)
      audio.removeEventListener("play", handlePlay)
      audio.removeEventListener("pause", handlePause)
      audio.removeEventListener("waiting", handleWaiting)
      audio.removeEventListener("playing", handlePlaying)
      audio.removeEventListener("canplay", handleCanPlay)
      audio.removeEventListener("emptied", handleEmptied)
      audio.removeEventListener("error", handleError)
      for (const type of syncing) audio.removeEventListener(type, sync)
    }
  }, [changeProgress, playhead])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    let previous = audio.currentTime
    const onTimeUpdate = () => {
      const current = audio.currentTime
      if (crossedSpokenEnd(previous, current, spokenEnd)) offerFinish()
      previous = current
    }
    const onSeeking = () => {
      previous = audio.currentTime
    }

    audio.addEventListener("timeupdate", onTimeUpdate)
    audio.addEventListener("seeking", onSeeking)
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate)
      audio.removeEventListener("seeking", onSeeking)
    }
  }, [spokenEnd])

  useEffect(() => {
    const spot = spotAt(slug, transcriptSegments, lineIndex)
    if (spot) usePageContext.getState().setEpisode(spot)
  }, [slug, transcriptSegments, lineIndex])

  useEffect(() => () => usePageContext.getState().clearEpisode(slug), [slug])

  const drawerSegment = transcriptSegments[drawerLine]
  const drawerOccurrence = useMemo(() => occurrenceAt(transcriptSegments, drawerLine), [transcriptSegments, drawerLine])
  const drawerContext = useMemo(() => {
    const spoken = (from: number, step: number) => {
      const lines: string[] = []
      for (let index = from; index >= 0 && index < transcriptSegments.length && lines.length < 2; index += step) {
        const text = transcriptSegments[index]?.text?.trim()
        if (text) lines.push(transcriptSegments[index].text)
      }
      return lines
    }
    return { before: spoken(drawerLine - 1, -1).reverse(), after: spoken(drawerLine + 1, 1) }
  }, [transcriptSegments, drawerLine])

  const handleTogglePlay = () => {
    const audio = audioRef.current!
    if (!audio.paused) return audio.pause()
    requestFollow()
    void audio.play()
  }

  /*
   * Where the thumb is while a drag is in progress, as a percentage, or null when nobody is
   * dragging.
   *
   * The slider is a controlled component whose value is derived from `progress`, and `progress` is
   * written by the audio element's `timeupdate`. Seeking on every pointer move therefore fed the
   * drag back into itself — move, seek, timeupdate, new value — and the thumb fought the finger.
   * Holding the position locally and seeking once on release breaks that loop, and it stops a long
   * drag from firing a seek per frame at the media element.
   */
  const [scrubPercent, setScrubPercent] = useState<number | null>(null)

  const progressPercent = duration > 0 ? (progress / duration) * 100 : 0
  const sliderPercent = scrubPercent ?? progressPercent
  /** The clock has to follow the thumb, or a drag that only commits on release is a drag done blind. */
  const displayedProgress = scrubPercent === null ? progress : (duration / 100) * scrubPercent

  // Base UI hands a single-value slider a plain number; Radix wrapped it in an array.
  const handleCommitProgress = (value: number) => {
    const time = (duration / 100) * value
    seekTo(time)
    /*
     * Write `progress` here rather than waiting for `timeupdate`. The slider reads its value from
     * the store, and between the seek and the first timeupdate the store still holds the old
     * position — the thumb would snap back to where the playhead was and then jump forward.
     */
    changeProgress(time)
    setScrubPercent(null)
  }

  /*
   * Safety net for a drag that never reports its end.
   *
   * Radix commits on pointerup, but a gesture can end without one — pointercancel when iOS decides
   * the swipe belongs to the system, or the pointer being captured away. `scrubPercent` would then
   * stay set, and the bar and the clock would sit frozen at the last drag position while the audio
   * kept playing, with no way back short of another drag.
   *
   * Clearing on the raw window events is free when the commit does arrive, because the commit
   * clears the same state. Keyed on the boolean, not on the percentage, or this would re-subscribe
   * on every pointer move of the drag.
   */
  const isScrubbing = scrubPercent !== null
  useEffect(() => {
    if (!isScrubbing) return
    const clear = () => setScrubPercent(null)
    window.addEventListener("pointerup", clear)
    window.addEventListener("pointercancel", clear)
    return () => {
      window.removeEventListener("pointerup", clear)
      window.removeEventListener("pointercancel", clear)
    }
  }, [isScrubbing])

  /*
   * lineIndex is not always a valid index:
   * - 0 at the start of an episode, so index - 1 is -1
   * - the last line once playback ends, so index + 1 is out of range
   * - transProgressToLineIndex has produced undefined in edge cases (undefined ± 1 = NaN)
   * Indexing out of range throws on .startTime, so guard before reading and actually disable the buttons.
   */
  const canGoPreLine = Number.isInteger(lineIndex) && lineIndex > 0
  const canGoNextLine = Number.isInteger(lineIndex) && lineIndex < transcriptSegments.length - 1

  const goToLine = (index: number) => {
    changeLineIndex(index)
    seekTo(transToSeconds(transcriptSegments[index].startTime))
  }

  const handleGoToPreLine = () => {
    if (canGoPreLine) goToLine(lineIndex - 1)
  }

  const handleGoToNextLine = () => {
    if (canGoNextLine) goToLine(lineIndex + 1)
  }

  return (
    <ChromeBar edge="bottom" className="mt-auto" data-transport="">
      <div className="mx-auto max-w-312 px-4 pb-2 md:px-6">
        {/*
        - preload="auto" starts resolving the tracking-redirect chain on page load, hiding the
          time-to-first-byte behind the time the user spends reading captions
        - src sits on <audio> rather than a <source> child: with <source>, a load failure such as a
          404 dispatches error on the *source* element only — <audio> stays quiet and audio.error
          stays null, so that entire class of failure is missed. On the media element every failure
          mode arrives here with a real MediaError.
      */}
        <audio ref={audioRef} src={audioSource} preload="auto">
          <p>
            Your browser doesnt support HTML5 audio. Here is a<a href={audioSource}>link to download the audio</a>{" "}
            instead.
          </p>
        </audio>
        <div className="relative">
          {/* items-center because the slider is now 44px tall for touch; without it the timestamps
            stretch to that height and sit against the top of the row. */}
          <div className={clsx("flex items-center gap-2 font-num text-meta", selecting && "invisible")}>
            <span>{formatClock(displayedProgress)}</span>
            <Slider
              step={0.01}
              value={sliderPercent}
              aria-label="Seek"
              disabled={selecting}
              // The raw value is a percentage; without this a screen reader reads out "50".
              aria-valuetext={formatClock(displayedProgress)}
              onValueChange={value => setScrubPercent(value)}
              onValueCommitted={handleCommitProgress}
            ></Slider>
            <span>{formatClock(duration)}</span>
          </div>

          <div className="relative flex justify-center items-center gap-4 py-2">
            <Button
              className={clsx(selecting && "invisible")}
              variant="icon"
              aria-label="Previous sentence"
              disabled={!canGoPreLine || selecting}
              onClick={handleGoToPreLine}
            >
              <RotateCcw></RotateCcw>
            </Button>
            <Button
              variant="icon-solid"
              aria-label={isPlaying ? "Pause" : "Play"}
              className={clsx(selecting && "invisible")}
              disabled={selecting}
              onClick={handleTogglePlay}
            >
              {isBuffering ? (
                <Loader2 className="animate-spin"></Loader2>
              ) : isPlaying ? (
                <Pause className="fill-on-fg" stroke="0"></Pause>
              ) : (
                <Play className="fill-on-fg" stroke="0"></Play>
              )}
            </Button>

            <Button
              className={clsx(selecting && "invisible")}
              aria-label="Next sentence"
              disabled={!canGoNextLine || selecting}
              variant="icon"
              onClick={handleGoToNextLine}
            >
              <RotateCw></RotateCw>
            </Button>

            {accountControls && (
              <div className={clsx("absolute right-0 flex items-center", selecting && "invisible")}>
                {showUnmarkMenu ? (
                  <CountdownMenu
                    header={
                      completion && (
                        <>
                          <CircleCheck className="size-3 shrink-0 fill-fg text-on-fg" aria-hidden="true" />
                          Finished {formatListenedDay(new Date(completion.finishedAt))}
                        </>
                      )
                    }
                    label="Mark as unfinished"
                    icon={RotateCcw}
                    side="top"
                    sideOffset={8}
                    onConfirm={handleUnmarkFinished}
                  >
                    <Button
                      ref={unmarkTriggerRef}
                      render={<Menu.Trigger></Menu.Trigger>}
                      variant="icon"
                      aria-label="Episode actions, marked as finished"
                      disabled={selecting}
                    >
                      <MoreDots></MoreDots>
                    </Button>
                  </CountdownMenu>
                ) : (
                  <>
                    <Menu.Root
                      open={finishMenuOpen}
                      onOpenChange={next => {
                        if (next && (isMarking || unmark.isPending)) return
                        setFinishMenuOpen(next)
                      }}
                      onOpenChangeComplete={open => {
                        if (open || !choseFinishRef.current) return
                        choseFinishRef.current = false
                        if (isMarking || unmark.isPending) return
                        autoOpenedRef.current = false
                        setFinishDay(formatListenedDay(new Date()))
                        setConfirmShown(true)
                        setConfirmOpen(true)
                      }}
                    >
                      <Button
                        ref={finishTriggerRef}
                        render={<Menu.Trigger></Menu.Trigger>}
                        variant="icon"
                        aria-label="Episode actions"
                        disabled={selecting}
                      >
                        <MoreDots></MoreDots>
                      </Button>
                      <Menu.Portal>
                        <Menu.Positioner className="z-popup outline-hidden" side="top" sideOffset={8} align="end">
                          <Menu.Popup className={MENU_POPUP_CLASS}>
                            <Menu.Item
                              className={MENU_ITEM_CLASS}
                              onClick={() => {
                                choseFinishRef.current = true
                              }}
                            >
                              <CircleCheckBig className="size-4 shrink-0" aria-hidden="true" />
                              Mark as finished
                            </Menu.Item>
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>

                    <Popover.Root
                      open={confirmOpen}
                      onOpenChange={next => {
                        if (!next) setConfirmOpen(false)
                      }}
                      onOpenChangeComplete={open => {
                        if (!open) setConfirmShown(false)
                      }}
                    >
                      <Popover.Portal>
                        <Popover.Positioner
                          className="z-popup outline-hidden"
                          anchor={finishTriggerRef}
                          side="top"
                          align="end"
                          sideOffset={8}
                        >
                          <Popover.Popup
                            initialFocus={() => !autoOpenedRef.current}
                            finalFocus={() => (autoOpenedRef.current ? false : finishTriggerRef.current)}
                            className={CONFIRM_POPUP_CLASS}
                          >
                            <div className="flex flex-col gap-2">
                              <Popover.Title className={clsx(display.className, "text-body")}>
                                Have you finished?
                              </Popover.Title>
                              <Popover.Description className="text-meta text-fg-muted">
                                {`This episode leaves the home page and gets the date ${finishDay}. You can undo that on the finished list.`}
                              </Popover.Description>
                            </div>
                            <div className="flex justify-end gap-2">
                              <Button render={<Popover.Close></Popover.Close>} variant="text" size="sm">
                                Not yet
                              </Button>
                              <Button render={<Popover.Close></Popover.Close>} size="sm" onClick={handleMarkFinished}>
                                Sure
                              </Button>
                            </div>
                          </Popover.Popup>
                        </Popover.Positioner>
                      </Popover.Portal>
                    </Popover.Root>
                  </>
                )}
              </div>
            )}

            {(accountControls || noting) && (
              <div className="absolute left-0 flex items-center">
                {noting ? (
                  <>
                    <Button variant="icon" aria-label="Stop selecting lines" onClick={flow.stop}>
                      <X></X>
                    </Button>
                    <Button
                      variant="icon"
                      aria-label="Write a note on these lines"
                      disabled={!noting.range}
                      onClick={() => flow.beginWriting()}
                    >
                      <PencilSparkles></PencilSparkles>
                    </Button>
                    {saveLinesButton !== "hidden" && (
                      <Button
                        variant="icon"
                        aria-label="Save these lines"
                        disabled={saveLinesButton === "disabled"}
                        onClick={flow.saveLines}
                      >
                        <Bookmark></Bookmark>
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    variant="icon"
                    aria-label="Select lines for a note"
                    disabled={!notes.signedOut && notes.reach !== "ok"}
                    onClick={() => {
                      flow.beginSelecting()
                      if (!notes.signedOut) audioRef.current?.pause()
                    }}
                  >
                    <ListChecks></ListChecks>
                  </Button>
                )}
              </div>
            )}
          </div>

          {playbackError && (
            <p role="alert" className="flex items-center justify-center gap-2 pb-1 text-meta text-fg-muted">
              {playbackError.message}
              <Button variant="text" size="inline" onClick={retry}>
                Retry
              </Button>
            </p>
          )}
        </div>

        <NoticeBoundary message="This line couldn’t open." onCaught={closeBrokenDrawer}>
          <SentenceDrawer
            open={drawerOpen}
            slug={slug}
            line={drawerLine}
            segment={drawerSegment}
            occurrence={drawerOccurrence}
            episodeName={name ?? ""}
            before={drawerContext.before}
            after={drawerContext.after}
            offsets={wordOffsets[drawerLine] ?? undefined}
            audioURL={audioSource}
            episodeAudioRef={audioRef}
            pausedEpisodeRef={drawerPausedEpisode}
            pausedForMentorRef={drawerPausedForMentor}
            actionsRef={drawerActionsRef}
            notes={notes}
            flow={flow}
            onClose={closeDrawer}
          ></SentenceDrawer>
        </NoticeBoundary>
      </div>
    </ChromeBar>
  )
}

export default Player
