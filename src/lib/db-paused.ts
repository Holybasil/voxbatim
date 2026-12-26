import { isDayKey } from "./records"

export const PAUSED = "paused"

const QUOTA = ["exceeded the data transfer quota", "exceeded the compute time quota"]
const OUT_OF_COMPUTE = "53000"

export const isPausedError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false
  const { message, code } = error as { message?: unknown; code?: unknown }
  if (code === OUT_OF_COMPUTE) return true
  if (typeof message !== "string") return false
  return message.includes("HTTP status 402") || QUOTA.some(sentence => message.includes(sentence))
}

export const pausedUntil = (nowMs: number): string => {
  const now = new Date(nowMs)
  const first =
    now.getUTCDate() === 1
      ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
      : Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  return new Date(first).toISOString().slice(0, 10)
}

export const isPausedDay = (value: unknown): value is string =>
  isDayKey(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

export const pausedUntilOf = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null) return null
  const { error, until } = body as { error?: unknown; until?: unknown }
  return error === PAUSED && isPausedDay(until) ? until : null
}

export const untilMs = (until: string) => Date.parse(`${until}T00:00:00Z`)

export const refusesUpFront = (until: string | null, nowMs: number) => until !== null && nowMs < untilMs(until)

export const untilLabel = (until: string, timeZone?: string) =>
  new Date(untilMs(until)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })

export const pausedClause = (until: string | null) => `Saving is paused${until ? ` until ${untilLabel(until)}` : ""}`

export const pausedRefusal = (verb: "save" | "remove" | "unmark", excerpt: string, until: string | null) =>
  `Couldn’t ${verb} “${excerpt}”. ${pausedClause(until)}.`

export const pausedNoteSave = (until: string | null) => `Couldn’t save this note. ${pausedClause(until)}.`

export const pausedUntilOfError = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null) return null
  const { until } = error as { until?: unknown }
  return isPausedDay(until) ? until : null
}
