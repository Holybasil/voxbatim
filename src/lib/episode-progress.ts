/**
 * Where the playhead was, and the two decisions that turn that into something worth storing.
 *
 * Named `episode-progress` rather than `progress` because the podcast store already has a `progress`
 * field holding the live playhead. This is the persisted, per-episode one; conflating them in a
 * filename is how someone ends up importing the wrong thing.
 *
 * **This is a convenience, not a possession.** A saved expression is something the reader made and
 * the server is its only home; a playhead position costs one scrub to recreate. That asymmetry is
 * why there is no tombstone, no merge, and no local fallback here — and why **nothing on the reading
 * path may depend on any of it.** Signed out, or with Neon unreachable, an episode plays, scrolls and
 * translates exactly as before; it simply starts at zero.
 *
 * Pure. The network lives in `episode-progress-sync.ts`.
 */
import type { EpisodeCompletion } from "./episode-completions"

export interface EpisodeProgress {
  slug: string
  positionSeconds: number
  /** What the episode was measured at when this was written. Null for a row written before it was known. */
  durationSeconds: number | null
  updatedAt: string
}

/** A draft on its way to the server. */
export interface ProgressDraft {
  slug: string
  positionSeconds: number
  durationSeconds: number | null
}

/**
 * How often a playing episode writes.
 *
 * `timeupdate` fires roughly four times a second. Writing on each would be ~14,000 requests for one
 * 30-minute episode, against a free plan whose whole design is to keep the compute asleep. Fifteen
 * seconds costs at most 120 writes an episode and loses at most fifteen seconds of position — well
 * under the margin where anyone would notice they had to scrub.
 */
export const WRITE_INTERVAL_MS = 15_000

/** Below this, nothing moved worth recording — and it keeps a paused player from rewriting its own row. */
export const MIN_POSITION_DELTA_SECONDS = 1

/** A position this close to the start is not worth resuming; it is where the episode starts anyway. */
export const MIN_RESUME_SECONDS = 15

/**
 * How close to the end a position is no longer worth resuming into.
 *
 * Resuming someone into the last few seconds of an episode they already heard is worse than starting
 * over: there is nothing left to listen to, and the fix — scrub back to the beginning — is exactly
 * the work the feature exists to save.
 */
export const END_MARGIN_SECONDS = 20

/** Past this, something chose a position and a stored one no longer applies. */
export const RESUME_TAKEOVER_SECONDS = 0.5

/**
 * Whether a deferred resume seek should still run once the audio finally reports its duration.
 *
 * One fact, and it is deliberately not "is the audio playing". **Never add a `!paused` test back.**
 * `play()` flips `paused` synchronously, long before any media data exists, so a seek deferred to
 * `loadedmetadata` read the page's own `?play=1` playback as a reader taking over, declined, and the
 * episode ran from zero — after which `shouldWrite` replaced the stored row with ~1s, so the bug ate
 * what it had failed to restore. It fired only when autoplay *succeeded*, which is why it looked
 * correct on iOS, where `play()` is usually refused.
 *
 * `paused` was never load-bearing even before that. A playhead still at the start is worth resuming
 * whoever pressed play, and one that something other than the resume moved is not, whoever moved it —
 * so who owns the playback answers nothing this needs, and asking anyway is what created the failure
 * above.
 */
export const shouldApplyResume = (currentTime: number, resumedAt: number | null = null): boolean =>
  Number.isFinite(currentTime) &&
  (currentTime <= RESUME_TAKEOVER_SECONDS ||
    (resumedAt !== null && Math.abs(currentTime - resumedAt) <= RESUME_TAKEOVER_SECONDS))

export const resumeCorrection = ({
  aimed,
  server,
  currentTime,
  landed,
}: {
  aimed: number | null
  server: number | null
  currentTime: number
  landed: boolean
}): { seekTo: number | null } | null => {
  if (aimed === server || (aimed !== null && server !== null && Math.abs(aimed - server) < MIN_POSITION_DELTA_SECONDS))
    return null
  if (!landed) return { seekTo: server }
  if (aimed === null || !Number.isFinite(currentTime) || Math.abs(currentTime - aimed) > RESUME_TAKEOVER_SECONDS)
    return null
  return { seekTo: server }
}

export const isEpisodeProgress = (value: unknown): value is EpisodeProgress => {
  if (typeof value !== "object" || value === null) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.slug === "string" &&
    row.slug.length > 0 &&
    typeof row.positionSeconds === "number" &&
    Number.isFinite(row.positionSeconds) &&
    row.positionSeconds >= 0 &&
    (row.durationSeconds === null ||
      (typeof row.durationSeconds === "number" && Number.isFinite(row.durationSeconds))) &&
    typeof row.updatedAt === "string"
  )
}

/**
 * What the cache should hold once a pull lands.
 *
 * **A pull cannot simply replace the cache, because a write can happen while it is in flight.** The
 * order that breaks it: a page mounts and starts a pull, playback moves the playhead past the write
 * threshold, `saveProgress` commits the new position optimistically, and only then does the pull
 * return — carrying the server's copy from before that write and rolling the position backwards. It
 * corrects itself at the next write, up to fifteen seconds later, which is long enough to see.
 *
 * **`writtenSince` is a set of slugs, not a comparison of timestamps.** Deciding by `updatedAt` would
 * put a browser clock against Neon's, and this project deliberately has the server stamp that column
 * so a wrong client clock cannot pin its own row as permanently newest. Which slugs *this tab* wrote
 * is a local fact and needs no clock at all.
 */
export const mergePulledProgress = (
  server: readonly EpisodeProgress[],
  local: readonly EpisodeProgress[],
  writtenSince: ReadonlySet<string>,
): EpisodeProgress[] => {
  if (writtenSince.size === 0) return [...server]

  const kept = local.filter(row => writtenSince.has(row.slug))
  const keptSlugs = new Set(kept.map(row => row.slug))
  return [...kept, ...server.filter(row => !keptSlugs.has(row.slug))]
}

export interface PutBack {
  slug: string
  at: number
}

export const PUT_BACK_HOLD_MS = 60_000

const holding = (mark: PutBack, now: number) => now - mark.at < PUT_BACK_HOLD_MS

export const withPutBacks = (
  rows: readonly EpisodeProgress[],
  marks: readonly PutBack[],
  now: number,
): EpisodeProgress[] => {
  const held = new Set(marks.filter(mark => holding(mark, now)).map(mark => mark.slug))
  return rows.map(row => (held.has(row.slug) ? { ...row, positionSeconds: 0 } : row))
}

export const settlePutBacks = (marks: readonly PutBack[], server: readonly EpisodeProgress[], now: number): PutBack[] =>
  marks.filter(mark => {
    const row = server.find(candidate => candidate.slug === mark.slug)
    return holding(mark, now) && row !== undefined && row.positionSeconds >= MIN_RESUME_SECONDS
  })

/**
 * Whether this tick is worth a request.
 *
 * `force` is what pausing, hiding the tab and leaving the page pass — the moments where losing the
 * last few seconds is most likely and most annoying. It skips the interval, never the delta check:
 * a pause that did not move the playhead has nothing new to say.
 */
export const shouldWrite = ({
  now,
  positionSeconds,
  lastWriteAt,
  lastWritePosition,
  force = false,
  arrivedByLink = false,
}: {
  now: number
  positionSeconds: number
  lastWriteAt: number | null
  lastWritePosition: number
  force?: boolean
  arrivedByLink?: boolean
}): boolean => {
  if (arrivedByLink) return false
  if (!Number.isFinite(positionSeconds) || positionSeconds < 0) return false
  if (lastWriteAt === null) return positionSeconds >= MIN_POSITION_DELTA_SECONDS
  if (Math.abs(positionSeconds - lastWritePosition) < MIN_POSITION_DELTA_SECONDS) return false
  return force || now - lastWriteAt >= WRITE_INTERVAL_MS
}

/**
 * Where to put the playhead on arrival, or null to leave it alone.
 *
 * Null for "barely started" and for "already finished" — in both cases zero is the better answer, and
 * returning it explicitly would be indistinguishable from a stored zero.
 */
export const resumePosition = (
  progress: EpisodeProgress | undefined | null,
  completion?: EpisodeCompletion | null,
): number | null => {
  if (completion) return null
  if (!progress) return null
  const { positionSeconds, durationSeconds } = progress
  if (!Number.isFinite(positionSeconds) || positionSeconds < MIN_RESUME_SECONDS) return null
  if (durationSeconds !== null && positionSeconds >= durationSeconds - END_MARGIN_SECONDS) return null
  return positionSeconds
}

export const linkVisitPosition = (entry: unknown, slug: string): number | null => {
  if (typeof entry !== "object" || entry === null) return null
  const { slug: entrySlug, position } = entry as Record<string, unknown>
  if (entrySlug !== slug || typeof position !== "number" || !Number.isFinite(position) || position < 0) return null
  return position
}

/**
 * 0–1 for a progress bar, or null when there is nothing honest to draw.
 *
 * Null rather than 0 when the duration is unknown: a bar at zero says "not started", which is a
 * different claim from "we do not know", and only one of them is true.
 */
export const progressFraction = (progress: EpisodeProgress | undefined | null): number | null => {
  if (!progress) return null
  const { positionSeconds, durationSeconds } = progress
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null
  return Math.min(1, Math.max(0, positionSeconds / durationSeconds))
}

/**
 * What a listen control should show. Three states, no more.
 *
 * Modelled on Apple Podcasts, where one pill is both the state and the play affordance rather than a
 * bar plus a separate button:
 *
 * - **unplayed** — a play glyph and the episode's full length
 * - **in-progress** — a play glyph, a short bar, and how much is *left*
 * - **finished** — a restart glyph and the full length again
 *
 * The distinction that carries the most is `finished` being a **different glyph, not grey text**.
 * Greying says "de-emphasised"; a restart arrow says what pressing it will do, which is the question
 * someone actually has at that moment.
 *
 * `unknown` is the fourth thing and it is not a state to render: signed out, or before the pull
 * lands, nothing here has been established. Showing "unplayed" then would be a claim, and the wrong
 * one for anybody who has listened on another device.
 */
export type ListenState = "unknown" | "unplayed" | "in-progress" | "finished"

export const listenState = (
  progress: EpisodeProgress | undefined | null,
  completion: EpisodeCompletion | undefined | null,
  loaded: boolean,
): ListenState => {
  if (!loaded) return "unknown"
  if (completion) return "finished"
  if (!progress) return "unplayed"
  // A row that never reached the resume threshold is a tap, not a listen; the control should still
  // read as untouched rather than showing a bar too thin to see.
  if (resumePosition(progress, completion) === null) return "unplayed"
  return "in-progress"
}

/**
 * Seconds still to listen to, or null when that cannot be stated.
 *
 * Only meaningful mid-episode: unplayed and finished both show the *full* length instead, so the one
 * number on the control always answers "how much time does pressing this cost me".
 */
export const remainingSeconds = (progress: EpisodeProgress | undefined | null): number | null => {
  if (!progress) return null
  const { positionSeconds, durationSeconds } = progress
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null
  return Math.max(0, durationSeconds - positionSeconds)
}

/**
 * Seconds as `1h 8m` / `37m` / `40s`.
 *
 * Minutes are rounded rather than floored above a minute: 3m59s reads as "4m", which is what someone
 * deciding whether to start it wants. Under a minute it falls back to seconds, because "0m" is not
 * an answer.
 */
export const formatDuration = (seconds: number | null | undefined): string => {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return ""
  if (seconds < 60) return `${Math.round(seconds)}s`

  const totalMinutes = Math.round(seconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
}
