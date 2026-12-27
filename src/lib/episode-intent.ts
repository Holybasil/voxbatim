export interface EpisodeIntent {
  sentence: string | null
  from: string | null
  n: number
  play: boolean
  resume: boolean
}

const occurrence = (value: string | null) => (value && /^\d+$/.test(value) ? Number(value) : 0)

export const episodeIntent = (search: string): EpisodeIntent => {
  const params = new URLSearchParams(search)
  const sentence = params.get("sentence") || null
  return {
    sentence,
    from: sentence ? null : params.get("from") || null,
    n: occurrence(params.get("n")),
    play: params.get("play") === "1",
    resume: params.get("resume") === "1",
  }
}

export const arrivesByLink = (intent: EpisodeIntent) => Boolean(intent.sentence || intent.from) && !intent.resume

export const sentenceHref = (slug: string, sentence: string, n = 0, { resume = false } = {}) => {
  const params = new URLSearchParams({ sentence })
  if (n > 0) params.set("n", String(n))
  if (resume) params.set("resume", "1")
  return `/podcasts/${slug}?${params}`
}

export const fromQuery = (from: string, n = 0) => {
  const params = new URLSearchParams({ from })
  if (n > 0) params.set("n", String(n))
  return `?${params}`
}

export const fromHref = (slug: string, from: string, n = 0) => `/podcasts/${slug}${fromQuery(from, n)}`

export const occurrenceAt = (rows: readonly { text?: string }[], line: number) => {
  const text = rows[line]?.text
  let n = 0
  for (let index = 0; index < line; index++) if (rows[index]?.text === text) n++
  return n
}
