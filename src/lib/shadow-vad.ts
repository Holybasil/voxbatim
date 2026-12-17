import { MAX_TAKE_SECONDS } from "./shadow-payload"

export const VAD_FRAME_MS = 50

const FLOOR_FRAMES = 6
const SPEECH_FRAMES = 3
const PAUSE_MS = 3000
const SILENT_MS = 6000
const TAKE_LIMIT_MS = MAX_TAKE_SECONDS * 1000
const DEAD_DB = -90

export type VadStop = "pause" | "silent" | "limit"

export interface VadLevels {
  floor: number | null
  open: number | null
  close: number | null
}

const openAbove = (floor: number) => Math.min(-30, Math.max(-45, floor + 15))
const quietBelow = (floor: number) => {
  const open = openAbove(floor)
  return Math.min(open - 3, Math.max(open - 6, floor + 6))
}

export interface VadOptions {
  pauseMs?: number
  silentMs?: number
  limitMs?: number
  floorFrames?: number
}

export const WORD_VAD: VadOptions = { pauseMs: 1000, silentMs: 2200, limitMs: 6000, floorFrames: 4 }

export const createVad = ({
  pauseMs = PAUSE_MS,
  silentMs = SILENT_MS,
  limitMs = TAKE_LIMIT_MS,
  floorFrames = FLOOR_FRAMES,
}: VadOptions = {}) => {
  const seed: number[] = []
  let floor: number | null = null
  let run = 0
  let loud = 0
  let spoke = false
  let lastLoud = 0

  const push = (t: number, db: number): VadStop | null => {
    if (t >= limitMs) return "limit"
    const live = Number.isFinite(db) && db > DEAD_DB
    if (floor === null) {
      if (live) seed.push(db)
      if (seed.length >= floorFrames) floor = seed.reduce((sum, value) => sum + value, 0) / seed.length
    } else if (!spoke) {
      const open = openAbove(floor)
      if (live && db > open) run++
      else {
        run = 0
        if (live) floor = floor * 0.95 + db * 0.05
      }
      if (run >= SPEECH_FRAMES) {
        spoke = true
        lastLoud = t
      }
    } else {
      loud = live && db > quietBelow(floor) ? loud + 1 : 0
      if (loud >= 2) lastLoud = t
    }
    if (spoke) return t - lastLoud >= pauseMs ? "pause" : null
    return t >= silentMs ? "silent" : null
  }

  const levels = (): VadLevels => {
    if (floor === null) return { floor: null, open: null, close: null }
    return { floor: Math.round(floor), open: Math.round(openAbove(floor)), close: Math.round(quietBelow(floor)) }
  }

  return {
    push,
    levels,
    get spoke() {
      return spoke
    },
    get ready() {
      return floor !== null
    },
  }
}

export const decibels = (rms: number) => 20 * Math.log10(rms)
