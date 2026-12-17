export interface EpisodeCompletion {
  slug: string
  finishedAt: string
}

export const isEpisodeCompletion = (value: unknown): value is EpisodeCompletion => {
  if (typeof value !== "object" || value === null) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.slug === "string" &&
    row.slug.length > 0 &&
    typeof row.finishedAt === "string" &&
    !Number.isNaN(new Date(row.finishedAt).getTime())
  )
}

export const completionFor = (completions: readonly EpisodeCompletion[], slug: string): EpisodeCompletion | undefined =>
  completions.find(row => row.slug === slug)

export const isoTime = (iso: string): number => {
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}

export const newestFinishedFirst = (completions: readonly EpisodeCompletion[]): EpisodeCompletion[] =>
  [...completions].sort((a, b) => isoTime(b.finishedAt) - isoTime(a.finishedAt))

export const crossedSpokenEnd = (previousSeconds: number, currentSeconds: number, spokenEnd: number | null): boolean =>
  spokenEnd !== null && previousSeconds < spokenEnd && currentSeconds >= spokenEnd

export const stoppedPastSpokenEnd = (positionSeconds: number | undefined, spokenEnd: number | null): boolean =>
  spokenEnd !== null &&
  positionSeconds !== undefined &&
  Number.isFinite(positionSeconds) &&
  positionSeconds >= spokenEnd
