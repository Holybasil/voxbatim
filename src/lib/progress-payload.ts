/**
 * Everything `/api/progress` is willing to believe from a request body.
 *
 * Its own module for the same reason `units-payload.ts` is: the route reads cookies through
 * `next/headers` and cannot be driven from vitest, so parsing is the only part of the write path a
 * test can reach.
 *
 * Unlike units, this is a **single-row upsert**, so there is no all-or-nothing question to answer —
 * one bad body is one rejected write.
 */
import { MAX_ID_LENGTH, text } from "./units-payload"

/**
 * A ceiling on a stored position.
 *
 * Not a security boundary — only an authenticated caller reaches here, and there is one of those. It
 * stops a client bug (an `Infinity` duration, a NaN coerced somewhere) from writing a row that would
 * render a progress bar off the end of the card forever. Twenty-four hours is far past any podcast
 * and far short of anything that could be mistaken for a real measurement.
 */
export const MAX_POSITION_SECONDS = 24 * 60 * 60

export interface IncomingProgress {
  slug: string
  positionSeconds: number
  durationSeconds: number | null
}

const seconds = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_POSITION_SECONDS ? value : null

/** The progress row in a POST body, or null if it is unusable. */
export const parseProgressPayload = (body: unknown): IncomingProgress | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>

  const slug = text(raw.slug, MAX_ID_LENGTH)
  if (!slug) return null

  const positionSeconds = seconds(raw.positionSeconds)
  if (positionSeconds === null) return null

  /*
   * The duration is optional, but an unusable one is a rejection rather than a silent null. Storing
   * null would say "we never knew", which is a different fact from "the client sent nonsense", and
   * the progress bar reads the two differently.
   */
  let durationSeconds: number | null = null
  if (raw.durationSeconds !== null && raw.durationSeconds !== undefined) {
    durationSeconds = seconds(raw.durationSeconds)
    if (durationSeconds === null) return null
  }

  return { slug, positionSeconds, durationSeconds }
}
