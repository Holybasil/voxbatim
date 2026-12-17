import { MAX_ID_LENGTH } from "./units-payload"

export const MAX_LISTENING_SECONDS = 24 * 60 * 60

export interface IncomingListening {
  slug: string
  seconds: number
}

export const parseListeningPayload = (body: unknown): IncomingListening | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>

  if (typeof raw.slug !== "string") return null
  const slug = raw.slug.trim()
  if (slug === "" || slug.length > MAX_ID_LENGTH) return null

  const seconds = raw.seconds
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null
  if (seconds <= 0 || seconds > MAX_LISTENING_SECONDS) return null

  return { slug, seconds }
}
