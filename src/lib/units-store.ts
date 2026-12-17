/**
 * Saved expressions — the shape of a unit and the pure rules that key it.
 *
 * **The server is the only place a unit lives.** The copy the UI reads is the `units` query in
 * `units-sync.ts`: no local storage, no offline queue, no writes that outlive a reload.
 *
 * `unitKey` mirrors the table's unique index, COALESCE included:
 *
 *   UNIQUE (user_id, kind, slug, sentence_text, COALESCE(selected_text, ''))
 *
 * If the two ever disagree, the database writes duplicate rows and nothing reports it.
 *
 * The anchor is text, never a timestamp — same rule the rest of this project follows. A unit points
 * at its host sentence by that sentence's exact text, so re-splitting a transcript leaves unchanged
 * sentences anchored and surfaces the changed ones as missing rather than pointing at the wrong
 * second of audio.
 */
import { type UnitKind, deriveKind, normalizeSelectedText } from "../../shared/selection.ts"

export interface Unit {
  id: string
  kind: UnitKind
  slug: string
  /** NULL when the whole sentence was taken — the same convention the Postgres column uses. */
  selectedText: string | null
  /** The anchor: the host sentence verbatim, as it appears in index.csv. */
  sentenceText: string
  /** Snapshot of the translation at save time. Only ever shown when the anchor stops resolving. */
  sentenceZh: string | null
  enrich: UnitEnrich | null
  senseNo: number
  sensePending: boolean
  contentSource: string
  contentUpdatedAt: string
  createdAt: string
  updatedAt: string
}

export interface UnitEnrich {
  lemmaKey: string
  lemmaDisplay: string
  pos: string
  lexicalType: string
  senseZh: string
  searchPatterns: string[]
}

/** Everything the dedupe key is derived from. Splitting it out lets the UI ask "is this already
 * saved?" before it has anything else to say about the unit. */
export interface UnitKeyDraft {
  slug: string
  sentenceText: string
  selectedText: string
}

export interface UnitDraft extends UnitKeyDraft {
  sentenceZh: string | null
  enrich?: UnitEnrich | null
  contentSource?: string
}

export interface UnitKeyParts {
  kind: UnitKind
  slug: string
  sentenceText: string
  selectedText: string | null
}

/*
 * NUL, not a space. Sentences are full of spaces, so a space-joined key lets two different units
 * collide: host "hello world" + selection "x" would produce the same string as host "hello" +
 * selection "world x". NUL cannot appear in a caption or a slug.
 */
const SEPARATOR = String.fromCharCode(0)

export const unitKey = ({ kind, slug, sentenceText, selectedText }: UnitKeyParts) =>
  [kind, slug, sentenceText, selectedText ?? ""].join(SEPARATOR)

/**
 * The key a raw selection would be stored under.
 *
 * `buildUnit` goes through this too. They must not be two implementations: the transport control
 * asks "is this already saved?" with the key from here, and if the two ever derived it differently
 * the button would read Save for something already stored, and saving it again would be a no-op —
 * a dead button with no error anywhere.
 */
export const draftKey = ({ slug, sentenceText, selectedText }: UnitKeyDraft) => {
  const selected = normalizeSelectedText(selectedText)
  const kind = deriveKind(selected, sentenceText)
  return unitKey({ kind, slug, sentenceText, selectedText: kind === "sentence" ? null : selected })
}

/*
 * crypto.randomUUID is only defined in a secure context. Production is https and dev is localhost,
 * both of which qualify — but reaching a server over a plain-http LAN address does not.
 * crypto.getRandomValues is defined everywhere, so the fallback is a version 4 UUID with the same
 * 122 random bits: the id is a primary key shared by every account, and a guessable one could be
 * taken first.
 */
export const uuidFromBytes = (bytes: Uint8Array) => {
  const b = Uint8Array.from(bytes)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = Array.from(b, byte => byte.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? uuidFromBytes(globalThis.crypto.getRandomValues(new Uint8Array(16)))

/**
 * The unit a draft becomes on the wire.
 *
 * Pure, with the id and the clock passed in, because everything it decides — the kind, the
 * normalised selection, the null that means "whole sentence" — has to agree with `draftKey` or the
 * row lands under a key the UI will never compute again.
 */
export const buildUnit = (draft: UnitDraft, id: string = newId(), nowIso: string = new Date().toISOString()): Unit => {
  const selected = normalizeSelectedText(draft.selectedText)
  const kind = deriveKind(selected, draft.sentenceText)

  return {
    id,
    kind,
    slug: draft.slug,
    selectedText: kind === "sentence" ? null : selected,
    sentenceText: draft.sentenceText,
    sentenceZh: draft.sentenceZh,
    enrich: kind === "selection" ? (draft.enrich ?? null) : null,
    senseNo: 1,
    sensePending: false,
    contentSource: draft.contentSource ?? "",
    contentUpdatedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

/**
 * Exported because the sync layer needs it too. What arrives from `/api/units` is our own server,
 * but it is still JSON off the network, and a malformed response must not be able to write nonsense
 * into the cache.
 */
export const isUnit = (value: unknown): value is Unit => {
  if (typeof value !== "object" || value === null) return false
  const unit = value as Record<string, unknown>
  return (
    typeof unit.id === "string" &&
    (unit.kind === "sentence" || unit.kind === "selection") &&
    typeof unit.slug === "string" &&
    typeof unit.sentenceText === "string" &&
    (unit.selectedText === null || typeof unit.selectedText === "string") &&
    /*
     * The timestamps are checked because something dereferences them without a guard: the
     * Saved tab sorts on `createdAt.localeCompare`, and `undefined.localeCompare` does not
     * degrade — it throws, and takes the whole page with it. `toUnit` always supplies both, so this
     * cannot fire against our own server today; that is an argument for the check being cheap, not
     * for leaving the one unguarded dereference outside what the guard covers.
     */
    typeof unit.createdAt === "string" &&
    typeof unit.updatedAt === "string" &&
    typeof unit.contentSource === "string" &&
    typeof unit.contentUpdatedAt === "string" &&
    Number.isInteger(unit.senseNo) &&
    typeof unit.sensePending === "boolean" &&
    (unit.enrich === null || isUnitEnrich(unit.enrich))
  )
}

export const isUnitEnrich = (value: unknown): value is UnitEnrich => {
  if (typeof value !== "object" || value === null) return false
  const enrich = value as Record<string, unknown>
  return (
    typeof enrich.lemmaKey === "string" &&
    typeof enrich.lemmaDisplay === "string" &&
    typeof enrich.pos === "string" &&
    typeof enrich.lexicalType === "string" &&
    typeof enrich.senseZh === "string" &&
    Array.isArray(enrich.searchPatterns) &&
    enrich.searchPatterns.every(pattern => typeof pattern === "string")
  )
}
