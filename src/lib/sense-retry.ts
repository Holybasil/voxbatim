import { UNITS_KEY } from "./account-keys"
import { json } from "./pull"
import { getQueryClient } from "./query-client"
import type { Unit } from "./units-store"

export const SENSE_RETRY_AFTER_MS = 10 * 60_000

export const needsSenseRetry = (units: readonly Unit[], now: number) =>
  units.some(unit => unit.sensePending && now - new Date(unit.createdAt).getTime() >= SENSE_RETRY_AFTER_MS)

let asked = false

export const retrySensesOnce = async () => {
  if (asked) return
  asked = true
  try {
    const response = await fetch("/api/units/senses", json("POST", {}))
    if (response.ok) void getQueryClient().invalidateQueries({ queryKey: UNITS_KEY })
  } catch {}
}
