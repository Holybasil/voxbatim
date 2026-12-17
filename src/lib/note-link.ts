import { correction, generate } from "lean-qr"

import { fromHref, fromQuery } from "./episode-intent"
import { type SentenceRow, shortestStart } from "./sentence-audio"
import { shortPath } from "./short-link"
import { PRODUCTION_ORIGIN } from "./site-origin"

export const QR_QUIET_MODULES = 1
export const MIN_MODULE_PIXELS = 3.5
const LOGO_SHARE = 0.28

export const noteHref = (slug: string, rows: SentenceRow[], index: number) => {
  const { from, n } = shortestStart(rows, index)
  return fromHref(slug, from, n)
}

export const noteLink = (slug: string, rows: SentenceRow[], index: number) =>
  `${PRODUCTION_ORIGIN}${noteHref(slug, rows, index)}`

export const shortEpisodeLink = (id: number) => `${PRODUCTION_ORIGIN}${shortPath(id)}`

export const shortNoteLink = (id: number, rows: SentenceRow[], index: number) => {
  const { from, n } = shortestStart(rows, index)
  return `${shortEpisodeLink(id)}${fromQuery(from, n)}`
}

export const sharedNoteLink = (
  slug: string,
  id: number | undefined,
  rows: SentenceRow[] | null | undefined,
  line: number | null,
) => {
  if (id === undefined)
    return rows && line !== null ? noteLink(slug, rows, line) : `${PRODUCTION_ORIGIN}/podcasts/${slug}`
  return rows && line !== null ? shortNoteLink(id, rows, line) : shortEpisodeLink(id)
}

export const qrCode = (url: string) => generate(url, { minCorrectionLevel: correction.Q })

export const logoModules = (size: number) => {
  const modules = Math.round(size * LOGO_SHARE)
  return modules % 2 ? modules : modules + 1
}

export const qrPixels = (size: number) => Math.ceil((size + QR_QUIET_MODULES * 2) * MIN_MODULE_PIXELS)
