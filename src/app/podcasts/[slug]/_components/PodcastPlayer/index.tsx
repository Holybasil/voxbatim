"use client"

import { type Drawer } from "@base-ui/react/drawer"
import { Toast } from "@base-ui/react/toast"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { InlineBoundary } from "@/components/Boundary"
import Toaster from "@/components/Toaster"
import { type WordTimings, isWordTimings, offsetsByRow } from "@/lib/caption-words"

import NoteBar from "../NoteBar"
import NoteCard from "../NoteCard"
import Player, { type PlayerRef } from "../Player"
import PodcastRollingCaptions from "../PodcastRollingCaptions"
import { useEpisodeNotes, useNoteFlow } from "../episode-notes"

const PodcastPlayer = props => {
  const { name, duration, transcriptSegments, audioSource, slug, hasWordTimings, firstLineOffsets } = props

  const playRef = useRef<PlayerRef>(null)
  const drawerActionsRef = useRef<Drawer.Root.Actions>(null)

  /*
   * Word-level timings, fetched after mount rather than handed down from the server component; only
   * the first line's offsets come down with the page, so the line that is current on arrival is
   * already split into words.
   * Fetched here rather than in either child because both use them: the captions' sweep and the
   * sentence drawer's.
   *
   * They are a static file beside index.csv, so the CDN serves and caches it. Reading it in the
   * server component instead would bake it into the prerendered HTML of every page load — 38KB on
   * this episode, ~220KB on the longest — paid before the audio even starts, for something that
   * only matters once playback is under way.
   *
   * Every failure here is swallowed on purpose, and none of them is a degraded page: no file, a
   * 404, a body that is not this shape, all leave the captions doing exactly what they did before,
   * one span per sentence. An episode without timings is untimed, not broken — the same rule
   * index.zh.json follows.
   */
  const [wordTimings, setWordTimings] = useState<WordTimings | null | undefined>(hasWordTimings ? undefined : null)
  const wordsPending = wordTimings === undefined

  useEffect(() => {
    if (!hasWordTimings) return
    let live = true
    fetch(`/podcast-folder/${slug}/index.words.json`)
      .then(response => (response.ok ? response.json() : null))
      .then(data => {
        if (live) setWordTimings(isWordTimings(data) ? data : null)
      })
      .catch(() => {
        if (live) setWordTimings(null)
      })
    return () => {
      live = false
    }
  }, [slug, hasWordTimings])

  const wordOffsets = useMemo(() => {
    if (wordTimings !== undefined) return offsetsByRow(wordTimings, transcriptSegments)
    const pending: (number[] | null)[] = transcriptSegments.map(() => null)
    if (pending.length > 0) pending[0] = firstLineOffsets ?? null
    return pending
  }, [wordTimings, transcriptSegments, firstLineOffsets])

  const handleJumpToTime = time => {
    playRef.current!.jumpToTime(time)
  }

  const handlePlayFromTime = time => {
    playRef.current!.playFromTime(time)
  }

  /*
   * Word highlighting samples the audio clock itself rather than the store's `progress`, which
   * `timeupdate` writes only ~4/sec. Read on demand, so it is safe to call from a frame loop.
   *
   * **useCallback is load-bearing, not habit.** The captions hold this in the dependency array of
   * the `requestAnimationFrame` effect that drives the sweep. A fresh identity per render would
   * tear that loop down and rebuild it on every render of this component, and this component now
   * has state: the word timings above. The ref it closes over is stable, so there is nothing to
   * depend on.
   */
  const readCurrentTime = useCallback(() => playRef.current?.currentTime() ?? 0, [])

  return (
    // Scoped to the episode page rather than the app layout: saving an expression is the only thing
    // that raises a toast, and it can only happen here.
    <Toast.Provider>
      <EpisodeBody
        slug={slug}
        name={name}
        duration={duration}
        audioSource={audioSource}
        transcriptSegments={transcriptSegments}
        wordOffsets={wordOffsets}
        wordsPending={wordsPending}
        playRef={playRef}
        drawerActionsRef={drawerActionsRef}
        readCurrentTime={readCurrentTime}
        onJumpToTime={handleJumpToTime}
        onPlayFromTime={handlePlayFromTime}
      ></EpisodeBody>
    </Toast.Provider>
  )
}

const EpisodeBody = ({
  slug,
  name,
  duration,
  audioSource,
  transcriptSegments,
  wordOffsets,
  wordsPending,
  playRef,
  drawerActionsRef,
  readCurrentTime,
  onJumpToTime,
  onPlayFromTime,
}) => {
  const notes = useEpisodeNotes(slug, transcriptSegments)
  const flow = useNoteFlow(slug, transcriptSegments, notes)

  return (
    <>
      <InlineBoundary
        message="Captions couldn’t be shown."
        className="absolute inset-0 pt-[var(--chrome-top)] pb-[var(--chrome-bottom)]"
      >
        <PodcastRollingCaptions
          slug={slug}
          transcriptSegments={transcriptSegments}
          onJumpToTime={onJumpToTime}
          onPlayFromTime={onPlayFromTime}
          readCurrentTime={readCurrentTime}
          wordOffsets={wordOffsets}
          wordsPending={wordsPending}
          drawerActionsRef={drawerActionsRef}
          notes={notes}
          flow={flow}
        ></PodcastRollingCaptions>
      </InlineBoundary>
      <Player
        ref={playRef}
        slug={slug}
        name={name}
        audioSource={audioSource}
        duration={duration}
        transcriptSegments={transcriptSegments}
        wordOffsets={wordOffsets}
        drawerActionsRef={drawerActionsRef}
        notes={notes}
        flow={flow}
      ></Player>
      <NoteBar flow={flow}></NoteBar>
      <NoteCard segments={transcriptSegments} notes={notes} flow={flow}></NoteCard>
      <Toaster></Toaster>
    </>
  )
}

export default PodcastPlayer
