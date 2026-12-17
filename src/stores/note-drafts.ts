import { create } from "zustand"

import { mergedBody } from "@/lib/note-lines"
import { newId } from "@/lib/units-store"

import { type LineRange } from "../../shared/note-lines.ts"

export interface NoteDraft {
  id: string
  slug: string
  range: LineRange
  body: string
  base: string
  includes: string[]
}

interface NoteDraftsState {
  drafts: Record<string, NoteDraft>
}

interface CoveredNote {
  id: string
  range: LineRange
  body: string
}

export const useNoteDrafts = create<NoteDraftsState>(() => ({ drafts: {} }))

export const keepDraft = (draft: NoteDraft) =>
  useNoteDrafts.setState(state => ({ drafts: { ...state.drafts, [draft.id]: draft } }))

export const dropDraft = (id: string) =>
  useNoteDrafts.setState(state => {
    if (!(id in state.drafts)) return state
    const drafts = { ...state.drafts }
    delete drafts[id]
    return { drafts }
  })

export const draftFor = (id: string): NoteDraft | undefined => useNoteDrafts.getState().drafts[id]

export const hasChanges = (draft: NoteDraft) => draft.body !== draft.base

const overlapping = (drafts: Record<string, NoteDraft>, slug: string, range: LineRange) =>
  Object.values(drafts).find(
    draft => draft.slug === slug && draft.range.start <= range.end && range.start <= draft.range.end,
  )

const withUnsaved = (left: NoteDraft, covered: readonly CoveredNote[]) => {
  const parts: string[] = []
  let placed = false
  for (const note of covered) {
    if (!left.includes.includes(note.id)) parts.push(note.body)
    else if (!placed) {
      parts.push(left.body)
      placed = true
    }
  }
  if (!placed) parts.push(left.body)
  return mergedBody(parts)
}

const resolveDraft = (
  slug: string,
  range: LineRange,
  covered: readonly CoveredNote[],
  currentId: string | null,
  makeId: () => string,
  drafts: Record<string, NoteDraft>,
) => {
  const current = currentId ? drafts[currentId] : undefined
  const left = current?.slug === slug ? current : overlapping(drafts, slug, range)
  const id = covered[0]?.id ?? left?.id ?? makeId()
  const base = mergedBody(covered.map(note => note.body))
  const body = left && hasChanges(left) ? withUnsaved(left, covered) : base
  const draft: NoteDraft = { id, slug, range, body, base, includes: covered.map(note => note.id) }
  return { left, draft }
}

export const previewDraft = (
  slug: string,
  range: LineRange,
  covered: readonly CoveredNote[],
  currentId: string | null,
  drafts: Record<string, NoteDraft> = useNoteDrafts.getState().drafts,
): NoteDraft => resolveDraft(slug, range, covered, currentId, () => "", drafts).draft

export const openDraft = (
  slug: string,
  range: LineRange,
  covered: readonly CoveredNote[],
  currentId: string | null,
  makeId: () => string = newId,
): NoteDraft => {
  const { left, draft } = resolveDraft(slug, range, covered, currentId, makeId, useNoteDrafts.getState().drafts)
  if (left && left.id !== draft.id) dropDraft(left.id)
  keepDraft(draft)
  return draft
}
