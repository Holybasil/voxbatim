const CYCLE_START_MS = Date.UTC(2026, 11, 3)
const DAY_MS = 86_400_000
const CYCLE_MS = 30 * DAY_MS

export const daysUntilQuotaResets = (nowMs: number) => {
  const cycles = Math.floor((nowMs - CYCLE_START_MS) / CYCLE_MS) + 1
  return Math.ceil((CYCLE_START_MS + cycles * CYCLE_MS - nowMs) / DAY_MS)
}

export const quotaMessage = (days: number) =>
  `Free scoring used up. ${days <= 1 ? "Back tomorrow." : `Back in ${days} days.`}`
