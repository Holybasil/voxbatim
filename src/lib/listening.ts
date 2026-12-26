import { WRITE_INTERVAL_MS, formatDuration } from "./episode-progress"

export interface ListeningTotal {
  slug: string
  seconds: number
}

export const isListeningTotal = (value: unknown): value is ListeningTotal => {
  if (typeof value !== "object" || value === null) return false
  const total = value as Record<string, unknown>
  return typeof total.slug === "string" && typeof total.seconds === "number" && Number.isFinite(total.seconds)
}

export interface ListenedFacts {
  seconds: number | undefined
  finished: boolean
  reached: boolean
}

export interface Listened {
  status: "Listened" | "Finished"
  duration: string | null
}

export const listened = ({ seconds, finished, reached }: ListenedFacts): Listened | null => {
  if (finished)
    return {
      status: "Finished",
      duration: reached && seconds !== undefined && seconds > 0 ? formatDuration(seconds) : null,
    }
  return reached ? { status: "Listened", duration: formatDuration(seconds ?? 0) } : null
}

export const listenedText = (facts: ListenedFacts): string | null => {
  const line = listened(facts)
  return line && (line.duration ? `${line.status} · ${line.duration}` : line.status)
}

export const MIN_LISTENING_SECONDS = 60

export const listenedMinutes = (seconds: number): number => Math.round(seconds / 60)

export const listenedMinutesLabel = (seconds: number): string => {
  const minutes = listenedMinutes(seconds)
  return minutes === 0 && seconds > 0 ? "<1" : String(minutes)
}

export const formatListened = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds))
  const parts = [
    [Math.floor(total / 3600), "h"],
    [Math.floor((total % 3600) / 60), "m"],
    [total % 60, "s"],
  ] as const
  const shown = parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`)
  return shown.length > 0 ? shown.join(" ") : "0s"
}

export const formatListenedDay = (date: Date): string =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date)

export interface ListeningMeter {
  since: number | null
  pendingMs: number
}

export const IDLE_METER: ListeningMeter = { since: null, pendingMs: 0 }

const runningMs = (meter: ListeningMeter, now: number): number =>
  meter.since === null ? 0 : Math.max(0, now - meter.since)

export const startMeter = (meter: ListeningMeter, now: number): ListeningMeter =>
  meter.since === null ? { ...meter, since: now } : meter

export const stopMeter = (meter: ListeningMeter, now: number): ListeningMeter =>
  meter.since === null ? meter : { since: null, pendingMs: meter.pendingMs + runningMs(meter, now) }

export const meteredSeconds = (meter: ListeningMeter, now: number): number =>
  (meter.pendingMs + runningMs(meter, now)) / 1000

export const drainMeter = (meter: ListeningMeter, now: number): { seconds: number; meter: ListeningMeter } => ({
  seconds: meteredSeconds(meter, now),
  meter: { since: meter.since === null ? null : Math.max(meter.since, now), pendingMs: 0 },
})

export const refundMeter = (meter: ListeningMeter, seconds: number): ListeningMeter => ({
  ...meter,
  pendingMs: meter.pendingMs + seconds * 1000,
})

export const MIN_SEND_SECONDS = 1

export const shouldSendListening = ({
  now,
  seconds,
  lastSentAt,
  force = false,
}: {
  now: number
  seconds: number
  lastSentAt: number
  force?: boolean
}): boolean =>
  Number.isFinite(seconds) && seconds >= MIN_SEND_SECONDS && (force || now - lastSentAt >= WRITE_INTERVAL_MS)
