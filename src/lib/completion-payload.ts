import { MAX_ID_LENGTH } from "./units-payload"

export interface IncomingCompletion {
  slug: string
}

export const parseCompletionPayload = (body: unknown): IncomingCompletion | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>

  if (typeof raw.slug !== "string") return null
  const slug = raw.slug.trim()
  if (slug === "" || slug.length > MAX_ID_LENGTH) return null

  return { slug }
}
