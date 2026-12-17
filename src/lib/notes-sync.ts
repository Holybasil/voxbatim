import { mutationOptions, queryOptions, useMutation } from "@tanstack/react-query"

import { NOTES_KEY } from "./account-keys"
import { type KnowledgeNote, isKnowledgeNote } from "./knowledge-note"
import { type Pull, type Reach, changeRows, fetchFresh, json, pullRows, reachOf, request, usePullView } from "./pull"
import { getQueryClient } from "./query-client"

const ENDPOINT = "/api/notes"

export const notesQuery = queryOptions<Pull<KnowledgeNote>>({
  queryKey: NOTES_KEY,
  queryFn: () => pullRows(ENDPOINT, "notes", isKnowledgeNote),
  staleTime: Infinity,
})

export const useNotes = (enabled = true) => usePullView({ ...notesQuery, enabled })

export const pullNotes = (): Promise<Reach> =>
  fetchFresh(getQueryClient(), notesQuery).then(
    pull => pull.reach,
    () => "unreachable",
  )

const SCOPE = { id: "notes" }

const holdPulls = () => getQueryClient().cancelQueries({ queryKey: NOTES_KEY })

const pullAfterWrite = () => {
  if (getQueryClient().isMutating({ mutationKey: NOTES_KEY }) > 1) return
  void getQueryClient().invalidateQueries({ queryKey: NOTES_KEY })
}

const forgetSignedIn = () =>
  getQueryClient().setQueryData<Pull<KnowledgeNote>>(NOTES_KEY, { reach: "signed-out", rows: [] })

const change = (rows: (notes: readonly KnowledgeNote[]) => readonly KnowledgeNote[], unconfirmed: boolean) =>
  changeRows<KnowledgeNote>(getQueryClient(), NOTES_KEY, rows, { unconfirmed })

const put = (note: KnowledgeNote) => (rows: readonly KnowledgeNote[]) =>
  rows.some(row => row.id === note.id) ? rows.map(row => (row.id === note.id ? note : row)) : [note, ...rows]

const restore = (id: string, previous: KnowledgeNote | undefined) => (rows: readonly KnowledgeNote[]) =>
  previous ? put(previous)(rows) : rows.filter(row => row.id !== id)

const noteIn = (value: unknown) => {
  const note = typeof value === "object" && value !== null ? (value as { note?: unknown }).note : undefined
  if (!isKnowledgeNote(note)) throw new Error("unreachable")
  return note
}

export const noteById = (id: string) =>
  getQueryClient()
    .getQueryData<Pull<KnowledgeNote>>(NOTES_KEY)
    ?.rows.find(row => row.id === id)

export type NoteSave = Pick<KnowledgeNote, "id" | "slug" | "firstOccurrence" | "lines" | "body"> & {
  absorb: string[]
}

const withoutAbsorbed = (absorb: readonly string[]) => (rows: readonly KnowledgeNote[]) =>
  rows.filter(row => !absorb.includes(row.id))

const putBack = (notes: readonly KnowledgeNote[]) => (rows: readonly KnowledgeNote[]) =>
  notes.reduce((current, note) => put(note)(current), rows)

export const saveNoteOptions = mutationOptions({
  mutationKey: [...NOTES_KEY, "save"],
  scope: SCOPE,
  networkMode: "always",
  mutationFn: async (note: NoteSave) => noteIn(await request(ENDPOINT, json("POST", note))),
  onMutate: async ({ absorb, ...note }: NoteSave) => {
    await holdPulls()
    const previous = noteById(note.id)
    const absorbed = absorb.flatMap(id => noteById(id) ?? [])
    const now = new Date().toISOString()
    change(
      rows => put({ ...note, createdAt: previous?.createdAt ?? now, updatedAt: now })(withoutAbsorbed(absorb)(rows)),
      true,
    )
    return { previous, absorbed }
  },
  onSuccess: (stored, { absorb }) => change(rows => put(stored)(withoutAbsorbed(absorb)(rows)), false),
  onError: (error, note, context) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    change(rows => putBack(context?.absorbed ?? [])(restore(note.id, context?.previous)(rows)), false)
  },
  onSettled: pullAfterWrite,
})

export const updateNoteBodyOptions = mutationOptions({
  mutationKey: [...NOTES_KEY, "body"],
  scope: SCOPE,
  networkMode: "always",
  mutationFn: async (edit: { id: string; body: string }) => noteIn(await request(ENDPOINT, json("PATCH", edit))),
  onMutate: async ({ id, body }: { id: string; body: string }) => {
    await holdPulls()
    const previous = noteById(id)
    if (previous) change(put({ ...previous, body }), true)
    return { previous }
  },
  onSuccess: stored => change(put(stored), false),
  onError: (error, { id }, context) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    if (context?.previous) change(restore(id, context.previous), false)
  },
  onSettled: pullAfterWrite,
})

export const deleteNoteOptions = mutationOptions({
  mutationKey: [...NOTES_KEY, "delete"],
  scope: SCOPE,
  networkMode: "always",
  mutationFn: async (id: string) => {
    await request(ENDPOINT, json("DELETE", { id }))
  },
  onMutate: async (id: string) => {
    await holdPulls()
    const previous = noteById(id)
    change(rows => rows.filter(row => row.id !== id), true)
    return { previous }
  },
  onSuccess: () => change(rows => rows, false),
  onError: (error, id, context) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    change(restore(id, context?.previous), false)
  },
  onSettled: pullAfterWrite,
})

export const useSaveNote = () => useMutation(saveNoteOptions)

export const useUpdateNoteBody = () => useMutation(updateNoteBodyOptions)

export const useDeleteNote = () => useMutation(deleteNoteOptions)
