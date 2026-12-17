"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { spokenWordCount } from "@/lib/caption-words"
import { type EpisodeAssets, loadEpisodeAssets } from "@/lib/episode-assets"
import { type SentenceWindow, findSentenceWindow } from "@/lib/sentence-audio"

/**
 * Playing one sentence on its own `<audio>`: the mentor dialog in Records' Saved tab,
 * and the sentence drawer on the episode page, where it keeps the drawer's playback apart from the
 * episode's.
 *
 * Everything is local state and refs. It must not reach for the episode page's zustand store: there
 * is no `PodcastStoreProvider` on `/records`, so `usePodcastStore` would throw and take the page
 * down, and hoisting the provider to the layout is the documented one-store-per-tab bug.
 *
 * **It never writes progress, and never reads it either.** `/api/progress` is last-write-wins with
 * no merge, so storing this sentence's timestamp would replace where the reader actually got to in
 * the episode — and the home page's bars, drawn from the same module-level cache, would jump to
 * match it.
 */

export interface SentenceSource {
  /** Absolute, so `audio.src` echoes it back unchanged. See the assignment below. */
  audioURL: string
  startSeconds: number
  endSeconds: number
  offsets: number[] | undefined
}

/** The sentence to play, or what to tell the reader about why it cannot be. */
export type LoadSentence = () => Promise<SentenceSource | string>

interface Playing {
  id: string
  startSeconds: number
  /** Playback stops here. Not a fade, not a tail — the highlight ends and the sound ends together. */
  endSeconds: number
  /** Absent when the sentence has no word times; then the line simply plays lit whole. */
  offsets: number[] | undefined
}

export interface SentencePlayer {
  audioRef: React.RefObject<HTMLAudioElement | null>
  /** The sentence holding the audio — whether it is running or paused part-way through. */
  playingId: string | null
  /** True while `playingId` is parked mid-sentence. Its sweep stays frozen where the voice stopped. */
  isPaused: boolean
  loadingId: string | null
  /** Milliseconds into the playing sentence. Null when nothing is playing. */
  elapsedMs: number | null
  /** The playing sentence's word times, for a caller that did not load them itself. */
  offsets: number[] | undefined
  error: string | null
  toggle: (id: string, load: LoadSentence) => void
  restart: (id: string, load: LoadSentence) => void
  stop: () => void
  release: () => void
}

export function useSentencePlayer({ onError }: { onError?: (message: string) => void } = {}): SentencePlayer {
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const [playing, setPlaying] = useState<Playing | null>(null)
  const [isPaused, setIsPaused] = useState(false)
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** The raw audio clock, never elapsed. See the frame loop below for why that distinction matters. */
  const [audioSeconds, setAudioSeconds] = useState(0)

  const fail = useCallback(
    (message: string) => {
      setError(message)
      onError?.(message)
    },
    [onError],
  )

  /*
   * Which press is the live one.
   *
   * Every await in `start` — the load, `loadedmetadata`, `play()` — is a window in which another
   * press can arrive. Without this, pressing A and then B while A is still loading starts A, which
   * is hard to reproduce and reads as a random fault rather than as a race.
   */
  const generation = useRef(0)

  /*
   * Both written synchronously beside their setState, not from an effect.
   *
   * `start` branches on them, and a press can land in the same frame as the one before it — an
   * effect would still be queued at that point, so the second press would read the state the first
   * one replaced. Nothing here needs the post-commit value; it needs the latest one.
   */
  const playingRef = useRef<Playing | null>(null)
  const loadingRef = useRef<string | null>(null)
  const finishedRef = useRef<Playing | null>(null)

  const start = useCallback(
    (id: string, load: LoadSentence, fromTop: boolean) => {
      const audio = audioRef.current
      if (!audio) return

      /*
       * The sentence already holding the audio pauses and resumes in place, exactly as the episode
       * page's transport does — same glyph, same behaviour, same mental model.
       *
       * Which way round is read off `audio.paused` rather than a ref, because the element is the one
       * thing that cannot drift from what is actually happening: a rejected `play()`, or the hard stop
       * below, both change it without going through this handler.
       *
       * Replaying is unaffected. A sentence that reached its end has already released ownership, so the
       * next press takes the full path and seeks back to the start. Only a *deliberate* pause part-way
       * resumes — which is the moment where resuming is what you wanted.
       */
      const owned = playingRef.current?.id === id ? playingRef.current : null
      if (owned) {
        if (!fromTop && !audio.paused) {
          audio.pause()
          setIsPaused(true)
          return
        }

        const mine = generation.current
        if (fromTop) audio.currentTime = owned.startSeconds
        setIsPaused(false)
        setError(null) // whatever went wrong last time is not what is happening now
        audio.play().catch(err => {
          if (mine !== generation.current) return
          const name = (err as { name?: string })?.name
          if (name === "AbortError") return
          setIsPaused(true)
          fail(`Playback didn't resume (${name ?? "unknown error"}). Try pressing play again.`)
        })
        return
      }

      // Pressing the spinner means "never mind", not "load it a second time". Without this the press
      // starts a second run of the same work and abandons the first, which is stable but pointless.
      if (!fromTop && loadingRef.current === id) {
        generation.current += 1
        loadingRef.current = null
        setLoadingId(null)
        return
      }

      const mine = ++generation.current
      audio.pause()
      playingRef.current = null
      finishedRef.current = null
      loadingRef.current = id
      setPlaying(null)
      setIsPaused(false)
      setError(null)
      setLoadingId(id)

      void (async () => {
        /*
         * Usually already resolved — a card prefetched it when it scrolled into view, and the drawer has
         * it in hand — and an already-resolved promise settles in this same task's microtask
         * checkpoint, so iOS still counts the click as user activation. Only a card pressed before its
         * prefetch landed pays a real round trip here, and that is the case the button's loading state
         * is for.
         */
        const source = await load()
        if (mine !== generation.current) return

        if (typeof source === "string") {
          loadingRef.current = null
          setLoadingId(null)
          fail(source)
          return
        }

        /*
         * Arm the seek before play(), the rule the episode page's resume had to learn: a fresh src is
         * readyState 0 and playback needs 3, so a seek deferred to `loadedmetadata` always lands
         * before a sample is audible. Setting currentTime any earlier is silently discarded.
         */
        /*
         * Ask the element, not a ref beside it.
         *
         * A ref outlives the `<audio>` — React remounts it whenever `SavedList` switches between its
         * list and its empty states — so a stale ref would still name the last URL while the fresh
         * element had no `src` at all, and this branch would skip the assignment and call `play()` on
         * nothing. Measured: deleting the only card mid-sentence gives a different element back.
         *
         * The comparison is safe because `audioURL` is already absolute, so `audio.src` echoes it back
         * unchanged and an equal URL is never re-assigned — re-assigning reloads the file, which is the
         * cost the per-episode cache exists to avoid.
         */
        if (audio.src !== source.audioURL) audio.src = source.audioURL

        const seek = () => {
          if (mine !== generation.current) return
          audio.currentTime = source.startSeconds
        }
        if (audio.readyState >= 1) seek()
        else audio.addEventListener("loadedmetadata", seek, { once: true })

        const started: Playing = {
          id,
          startSeconds: source.startSeconds,
          endSeconds: source.endSeconds,
          offsets: source.offsets,
        }
        playingRef.current = started
        loadingRef.current = null
        setPlaying(started)
        setAudioSeconds(source.startSeconds)
        setLoadingId(null)

        try {
          await audio.play()
        } catch (err) {
          if (mine !== generation.current) return
          const name = (err as { name?: string })?.name
          if (name === "AbortError") return // another press interrupted this one; not a failure
          playingRef.current = null
          setPlaying(null)
          fail(`Playback didn't start (${name ?? "unknown error"}). Try pressing play again.`)
        }
      })()
    },
    [fail],
  )

  const toggle = useCallback((id: string, load: LoadSentence) => start(id, load, false), [start])
  const restart = useCallback((id: string, load: LoadSentence) => start(id, load, true), [start])

  const stop = useCallback(() => {
    generation.current += 1
    audioRef.current?.pause()
    playingRef.current = null
    finishedRef.current = null
    loadingRef.current = null
    setPlaying(null)
    setIsPaused(false)
    setLoadingId(null)
    setError(null)
  }, [])

  const release = useCallback(() => {
    stop()
    const audio = audioRef.current
    if (!audio?.hasAttribute("src")) return
    audio.removeAttribute("src")
    audio.load()
  }, [stop])

  /*
   * One frame loop, doing two jobs: stopping at the sentence's end, and moving the word sweep.
   *
   * It reads `audio.currentTime` directly rather than a `timeupdate` value — that event fires about
   * four times a second, up to 250ms stale against a median word of 300ms, which on the episode page
   * lit words most of the way through themselves.
   *
   * It re-renders on the *word boundary*, not on the frame: `spokenWordCount` is the gate and is the
   * same function the render uses, so the two can never disagree about where a word starts. About
   * three renders a second. A sentence with no word times never re-renders at all — nothing on
   * screen changes until it stops.
   *
   * **It keeps running while paused, deliberately.** A paused element's `currentTime` is frozen, so
   * the word count cannot move and no render happens — the whole cost is one comparison a frame, and
   * the sweep parks itself where the voice stopped for free. Gating the effect on `isPaused` instead
   * would tear the loop down and rebuild it on resume, leaving a commit's worth of playback with
   * nothing watching for the end. That gap only matters when the pause was within a frame of the
   * end, which is exactly the case the measured 2–6ms stop accuracy is about.
   */
  const sweptTo = useRef(-1)

  useEffect(() => {
    if (!playing) return

    const audio = audioRef.current
    if (!audio) return

    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)

      const seconds = audio.currentTime

      /*
       * Hard stop. <audio> has no native stop-at, and the loop is already reading the clock every
       * frame, so this costs nothing beyond the comparison.
       *
       * **`ended` and `error` are part of the exit, not decoration.** The clock comparison alone is
       * an exit that the clock can decline to reach: if a line's `endTime` sits past the file's real
       * duration, `currentTime` stops at the duration and this test is never true again — the card
       * stays in the playing state for good and this loop spins at 60fps behind it. Reproduced by
       * serving a CSV whose last line ends 1.5s past the audio; without these two clauses the card
       * never leaves Pause. It does not fire on the shipped library, but the margin on
       * `friendship-breakups` is **0.000s** — its last caption ends at 1858.351 against a measured
       * 1858.351020 — so "it happens to land" is the whole of what is protecting it. A stream that
       * fails mid-sentence freezes the clock the same way, which is the other half of this.
       */
      if (seconds >= playing.endSeconds || audio.ended || audio.error) {
        audio.pause()
        playingRef.current = null
        finishedRef.current = audio.error ? null : playing
        setPlaying(null)
        setIsPaused(false)
        return
      }

      if (!playing.offsets) return

      const count = spokenWordCount(playing.offsets, (seconds - playing.startSeconds) * 1000)
      if (count === sweptTo.current) return
      sweptTo.current = count
      setAudioSeconds(seconds)
    })

    return () => {
      cancelAnimationFrame(frame)
      // Reset, do not merely cancel. React's dev double-invoke runs mount → cleanup → mount on the
      // same instance, so a ref carried across would make the next run believe it had already swept
      // to that word — the same class of bug that once wedged the episode page's measure loop for
      // the lifetime of the page, invisibly in a production build.
      sweptTo.current = -1
    }
  }, [playing])

  useEffect(() => {
    const audio = audioRef.current
    if (!playing || !audio) return
    const owned = () => playingRef.current === playing
    const onPlayState = () => {
      if (owned()) setIsPaused(audio.paused)
    }
    const onEnded = () => {
      if (!owned()) return
      playingRef.current = null
      finishedRef.current = playing
      setPlaying(null)
      setIsPaused(false)
    }
    audio.addEventListener("play", onPlayState)
    audio.addEventListener("pause", onPlayState)
    audio.addEventListener("ended", onEnded)
    return () => {
      audio.removeEventListener("play", onPlayState)
      audio.removeEventListener("pause", onPlayState)
      audio.removeEventListener("ended", onEnded)
    }
  }, [playing])

  useEffect(() => {
    const audio = audioRef.current
    if (playing || !audio) return
    const onOutsidePlay = () => {
      if (playingRef.current) return
      const last = finishedRef.current
      if (!last || loadingRef.current) {
        audio.pause()
        return
      }
      audio.currentTime = last.startSeconds
      playingRef.current = last
      setPlaying(last)
      setAudioSeconds(last.startSeconds)
      setIsPaused(false)
      setError(null)
    }
    audio.addEventListener("play", onOutsidePlay)
    return () => audio.removeEventListener("play", onOutsidePlay)
  }, [playing])

  // Leaving the page stops the sound. The element unmounts with this component anyway; pausing
  // first means a navigation mid-sentence cannot leave a detached element still decoding.
  useEffect(() => () => audioRef.current?.pause(), [])

  return {
    audioRef,
    playingId: playing?.id ?? null,
    isPaused,
    loadingId,
    elapsedMs: playing ? (audioSeconds - playing.startSeconds) * 1000 : null,
    offsets: playing?.offsets,
    error,
    toggle,
    restart,
    stop,
    release,
  }
}

export const sourceAt = (assets: EpisodeAssets, sentence: Extract<SentenceWindow, { ok: true }>): SentenceSource => ({
  audioURL: assets.audioURL,
  startSeconds: sentence.startSeconds,
  endSeconds: sentence.endSeconds,
  offsets: assets.offsets[sentence.index] ?? undefined,
})

export const CAPTIONS_FAILED =
  "Couldn't load this episode's captions, so there is nothing to play from. Nothing is lost."
export const LINE_GONE = "This line isn't in the episode's captions any more, so it can't be played here."

export const loadSentence = async (slug: string, sentenceText: string): Promise<SentenceSource | string> => {
  const assets = await loadEpisodeAssets(slug)
  if (!assets) return CAPTIONS_FAILED

  const sentence = findSentenceWindow(assets.rows, sentenceText)
  if (!sentence.ok) return LINE_GONE

  return sourceAt(assets, sentence)
}
