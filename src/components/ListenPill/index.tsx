"use client"

import { Play, RotateCcw } from "lucide-react"

import EpisodeLink from "@/components/EpisodeLink"
import { completionFor } from "@/lib/episode-completions"
import { useCompletions } from "@/lib/episode-completions-sync"
import { formatDuration, listenState, progressFraction, remainingSeconds } from "@/lib/episode-progress"
import { useProgress } from "@/lib/episode-progress-sync"
import { cn } from "@/lib/utils"

/**
 * One pill that is both "how far did I get" and "start it".
 *
 * Modelled on Apple Podcasts, where a single control carries the state rather than a bar plus a
 * separate button. Three states, and the glyph is what separates them:
 *
 * - **unplayed** — play glyph, full length
 * - **in-progress** — play glyph, a short bar, and how much is *left*
 * - **finished** — restart glyph, full length again
 *
 * Finished is a **different glyph, not grey text**. Grey says "de-emphasised"; a restart arrow says
 * what pressing it will do, which is the question someone has at that moment.
 *
 * The number always answers "what does pressing this cost me" — time remaining mid-episode, the whole
 * length at either end.
 */

/**
 * `unknown` renders exactly like `unplayed`, and that is not a compromise.
 *
 * The first version rendered nothing until a pull landed, reasoning that claiming "unplayed" for a
 * signed-out reader would be a lie. It conflated two things: how far you got, which we genuinely do
 * not know, and how long the episode is, which is in the list JSON and is nobody's secret. The cost
 * was that a signed-out visitor saw no durations at all and had no play affordance.
 *
 * A play glyph and a length make no claim about whether you listened — they say "press this, it
 * takes 37m". The claim would be a distinct unplayed marker, an Apple-style blue dot; there isn't
 * one, so the two states are indistinguishable by design rather than by accident. Only
 * `in-progress` and `finished` assert anything, and neither can be reached without data.
 */
const ListenPill = ({
  slug,
  durationSeconds,
  className,
  prefetch = false,
}: {
  slug: string
  durationSeconds?: number
  prefetch?: boolean
  className?: string
}) => {
  const progressPull = useProgress()
  const completionsPull = useCompletions()
  const progress = progressPull.rows.find(row => row.slug === slug)
  const completion = completionFor(completionsPull.rows, slug)
  const loaded = progressPull.settled && completionsPull.settled
  const state = listenState(progress, completion, loaded)

  const fraction = progressFraction(progress)
  const remaining = remainingSeconds(progress)

  /*
   * Mid-episode shows what is left; either end shows the whole thing. The stored duration wins over
   * the list's when both exist — it was measured against the file actually being played, and the
   * list's is the same measurement one build older.
   */
  const label =
    state === "in-progress"
      ? formatDuration(remaining)
      : formatDuration(progress?.durationSeconds ?? durationSeconds ?? null)

  // No length from either source — an episode ingested before durationSeconds joined the list, with
  // nobody having played it. A pill with a glyph and no number says less than no pill.
  if (!label) return null

  const Glyph = state === "finished" ? RotateCcw : Play
  const description =
    state === "finished"
      ? `Listen again from the start — ${label}`
      : state === "in-progress"
        ? `Continue — ${label} left`
        : `Play — ${label}`

  return (
    /*
     * `?play=1` is the difference between this and clicking the cover.
     *
     * Following a link into an episode is not a request for sound — that rule governs `?sentence=`
     * and the gap-skip path and still does. A play glyph is a different intent, and the parameter is
     * how the intent survives the navigation. iOS may still refuse to start without a gesture on the
     * destination page; the fallback is an episode parked at the right position with the transport
     * ready, which is where it would have been anyway.
     */
    /*
     * A sibling of the card's link, never inside it. Nested anchors are invalid HTML — the browser
     * splits them apart and the inner href is what gets dropped, so the pill would silently navigate
     * without `?play=1`. stopPropagation does not help: the nesting is undone before any handler runs.
     */
    <EpisodeLink
      prefetch={prefetch}
      href={`/podcasts/${slug}?play=1`}
      aria-label={description}
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-full px-3 text-label text-fg-soft transition-colors",
        "bg-fg/10 hover:bg-fg/20",
        className,
      )}
    >
      <Glyph className="size-3.5 shrink-0" fill={state === "finished" ? "none" : "currentColor"} aria-hidden="true" />
      {state === "in-progress" && fraction !== null && (
        <span className="h-1 w-8 overflow-hidden rounded-full bg-fg/20" aria-hidden="true">
          <span className="block h-full rounded-full bg-fg" style={{ width: `${Math.round(fraction * 100)}%` }} />
        </span>
      )}
      <span className="font-num">{label}</span>
    </EpisodeLink>
  )
}

export default ListenPill
