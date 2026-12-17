/**
 * Everything `/api/units` is willing to believe from a request body.
 *
 * This exists as its own module for one reason: the routes read cookies through `next/headers` and
 * therefore cannot be driven from vitest, so parsing is the only part of the write path that any
 * automated test can reach. Leaving it inline would leave the project's sole write path with no
 * coverage at all.
 *
 * **All or nothing.** One bad unit rejects the whole request. A partial write during the first-pull
 * merge would leave a device believing it had synced, with no record of what was dropped — the same
 * rule `translate.mjs` follows for the same reason.
 */
import { lemmaKey } from "../../shared/lemma-key.ts"
import { type UnitKind, deriveKind, isWithinSentence, normalizeSelectedText } from "../../shared/selection.ts"
import { type UnitEnrich } from "./units-store"

/**
 * Caps, not validation of intent. Only an authenticated caller reaches here and there is only one of
 * those, so these are not defending against an attacker — they stop a client bug from writing a row
 * nothing can display and from spending the free plan's 0.5 GB on a single mistake.
 */
export const MAX_SENTENCE_LENGTH = 4000
export const MAX_SELECTION_LENGTH = 1000
export const MAX_ID_LENGTH = 200
export const MAX_UNITS_PER_REQUEST = 500
export const MAX_KEY_TEXT_BYTES = 800

const fitsKey = (value: string | null) => value === null || new TextEncoder().encode(value).length <= MAX_KEY_TEXT_BYTES

/** A unit as it arrives: no `updatedAt`, because the server stamps that itself. `createdAt` is
 * optional and preserved when given, so importing a device's cache keeps the order things were
 * saved in. */
export interface IncomingUnit {
  id: string
  kind: UnitKind
  slug: string
  selectedText: string | null
  sentenceText: string
  sentenceZh: string | null
  enrich: UnitEnrich | null
  contentSource: string
  createdAt: string | null
}

export const MAX_ENRICH_FIELD_LENGTH = 200
export const MAX_SEARCH_PATTERNS = 30

const parseEnrich = (value: unknown): UnitEnrich | null | undefined => {
  if (value === null || value === undefined) return null
  if (typeof value !== "object") return undefined
  const raw = value as Record<string, unknown>
  const lemmaDisplay = text(raw.lemmaDisplay, MAX_ENRICH_FIELD_LENGTH)
  const pos = text(raw.pos, MAX_ENRICH_FIELD_LENGTH)
  const lexicalType = text(raw.lexicalType, MAX_ENRICH_FIELD_LENGTH)
  const senseZh = text(raw.senseZh, MAX_ENRICH_FIELD_LENGTH)
  if (!lemmaDisplay || !pos || !lexicalType || !senseZh) return undefined
  const patterns = raw.searchPatterns
  if (!Array.isArray(patterns) || patterns.length > MAX_SEARCH_PATTERNS) return undefined
  if (!patterns.every(pattern => text(pattern, MAX_ENRICH_FIELD_LENGTH) !== null)) return undefined
  const key = lemmaKey(lemmaDisplay)
  if (key === "") return undefined
  return {
    lemmaKey: key,
    lemmaDisplay: lemmaDisplay.trim(),
    pos,
    lexicalType,
    senseZh: senseZh.trim(),
    searchPatterns: patterns as string[],
  }
}

export const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() !== "" && value.length <= max ? value : null

export const optionalText = (value: unknown, max: number) => {
  if (value === null || value === undefined) return null
  return typeof value === "string" && value.length <= max ? value : undefined
}

/** An ISO timestamp, or null. Anything unparseable is a rejection rather than a silent `now()` —
 * a wrong save time is not worth inventing. */
const timestamp = (value: unknown) => {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

const parseUnit = (value: unknown): IncomingUnit | null => {
  if (typeof value !== "object" || value === null) return null
  const raw = value as Record<string, unknown>

  const id = text(raw.id, MAX_ID_LENGTH)
  const slug = text(raw.slug, MAX_ID_LENGTH)
  const sentenceText = text(raw.sentenceText, MAX_SENTENCE_LENGTH)
  if (!id || !slug || !sentenceText) return null

  if (raw.kind !== "sentence" && raw.kind !== "selection") return null
  const kind: UnitKind = raw.kind

  const sentenceZh = optionalText(raw.sentenceZh, MAX_SENTENCE_LENGTH)
  if (sentenceZh === undefined) return null

  const createdAt = timestamp(raw.createdAt)
  if (createdAt === undefined) return null

  const selectedText = optionalText(raw.selectedText, MAX_SELECTION_LENGTH)
  if (selectedText === undefined) return null
  if (!fitsKey(sentenceText) || !fitsKey(selectedText)) return null

  /*
   * kind and selectedText are two views of one fact, and `unitKey` derives the storage key from
   * both. A row saying "sentence" while carrying a selection — or the reverse — is a row the client
   * could never look up again, because the key it would compute is not the key it was stored under.
   */
  const normalised = selectedText === null ? null : normalizeSelectedText(selectedText)
  if (kind === "sentence" && normalised !== null) return null
  if (kind === "selection" && normalised === null) return null
  if (normalised !== null) {
    if (normalised === "") return null
    // The same two rules the client applies at capture: a selection belongs to its host sentence,
    // and one covering the whole sentence is a sentence unit rather than a selection.
    if (!isWithinSentence(normalised, sentenceText)) return null
    if (deriveKind(normalised, sentenceText) !== "selection") return null
  }

  const enrich = parseEnrich(raw.enrich)
  if (enrich === undefined) return null
  if (enrich !== null && kind !== "selection") return null

  const contentSource = optionalText(raw.contentSource, MAX_ID_LENGTH)
  if (contentSource === undefined) return null

  return {
    id,
    kind,
    slug,
    selectedText: normalised,
    sentenceText,
    sentenceZh,
    enrich,
    contentSource: contentSource ?? "",
    createdAt,
  }
}

/** The units in a POST body, or null if any part of it is unusable. */
export const parseUnitsPayload = (body: unknown): IncomingUnit[] | null => {
  if (typeof body !== "object" || body === null) return null
  const units = (body as Record<string, unknown>).units
  if (!Array.isArray(units) || units.length === 0 || units.length > MAX_UNITS_PER_REQUEST) return null

  const parsed = units.map(parseUnit)
  return parsed.every(unit => unit !== null) ? (parsed as IncomingUnit[]) : null
}

/** The id in a DELETE body, or null. */
export const parseIdPayload = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null) return null
  return text((body as Record<string, unknown>).id, MAX_ID_LENGTH)
}

/** The body of a PATCH: which saved expression, and which answer its card should now come from. */
export const parseSourcePayload = (body: unknown): { id: string; source: string } | null => {
  if (typeof body !== "object" || body === null) return null
  const raw = body as Record<string, unknown>
  const id = text(raw.id, MAX_ID_LENGTH)
  const source = optionalText(raw.source, MAX_ID_LENGTH)
  if (!id || source === undefined || source === null) return null
  return { id, source }
}
