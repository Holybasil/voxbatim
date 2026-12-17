import type { Metadata } from "next"

import PageShell from "@/components/PageShell"

import NotesList from "./_components/NotesList"

export const metadata: Metadata = { title: "Notes" }

const ACTIONS_ID = "notes-actions"

const NotesPage = () => (
  <PageShell title="Notes" action={<div id={ACTIONS_ID} className="flex items-center gap-4"></div>}>
    <NotesList actionsId={ACTIONS_ID}></NotesList>
  </PageShell>
)

export default NotesPage
