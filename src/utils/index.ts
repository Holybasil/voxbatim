const SECONDS_IN_ONE_MINUTE = 60
const SECONDS_IN_HOUR = 60 * SECONDS_IN_ONE_MINUTE // 3600;

/**
 * Parse a caption timestamp into seconds.
 *
 * - Reads from the tail so both formats work: `MM:SS.mmm` (early hand-made CSVs) and
 *   `HH:MM:SS.mmm` (produced by scripts/ingest.mjs)
 * - Reading from the front treats the first segment as minutes, which silently misaligns
 *   any episode of 60 minutes or more
 * - Requires a fractional part. `"01:02"` parses as 1.02s, not 62s — every producer emits
 *   `.mmm`, so this is a precondition rather than a supported input
 */
export const transToSeconds = (timeString: string) => {
  const parts = timeString.split(/[:.]/)
  // Parse ms from the raw string, not parseInt: "001" would become 1 → 0.1s instead of 0.001s
  const milliseconds = parseFloat(`0.${parts.pop() ?? "0"}`)
  const seconds = parseInt(parts.pop() ?? "0", 10)
  const minutes = parseInt(parts.pop() ?? "0", 10)
  const hours = parseInt(parts.pop() ?? "0", 10)

  return hours * SECONDS_IN_HOUR + minutes * SECONDS_IN_ONE_MINUTE + seconds + milliseconds
}

/**
 * Enough of a sentence to identify it in a label without reading the whole line.
 *
 * Used by the caption row's translation toggle and by the selection popover, which both name the
 * text they act on. Shared so the two never drift into different truncation lengths.
 */
export const labelExcerpt = (text: string) => (text.length > 48 ? `${text.slice(0, 48)}…` : text)

export const parseSecondsToTimestamp = (s: number) => {
  const hours = Math.floor(s / SECONDS_IN_HOUR)
  const minutes = Math.floor((s % SECONDS_IN_HOUR) / SECONDS_IN_ONE_MINUTE)
  const seconds = Math.floor(s % SECONDS_IN_ONE_MINUTE)
  return {
    hours,
    minutes,
    seconds,
  }
}

export const formatClock = (s: number) => {
  const { hours, minutes, seconds } = parseSecondsToTimestamp(s)
  const mmss = `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
  return hours > 0 ? `${hours}:${mmss}` : mmss
}
