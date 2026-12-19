import { neon } from "@neondatabase/serverless"

import { describe } from "./db-errors.ts"
import type { CaptionRow } from "./unit-anchors.ts"
import { UNDEFINED_TABLE, notesLostBy, notesQuery, toAnchorNote } from "./unit-anchors.ts"

/**
 * The live notes in these episodes, or null while `knowledge_notes` does not exist yet.
 */
export const readNotes = async (
  sql: { query: (text: string, params: unknown[]) => Promise<Record<string, unknown>[]> },
  slugs: string[] = [],
) => {
  const { text, params } = notesQuery(slugs)
  try {
    return (await sql.query(text, params)).map(toAnchorNote)
  } catch (error) {
    if ((error as { code?: string } | null)?.code === UNDEFINED_TABLE) return null
    throw error
  }
}

/**
 * Which notes a caption change would leave without their lines. Warns, never blocks: a note keeps
 * showing the lines it saved, so only its link and its place in the episode are lost.
 */
export const warnNotesLost = async (
  url,
  slug: string,
  before: CaptionRow[],
  after: CaptionRow[],
  indent = "   ",
): Promise<{ id: string; texts: string[] }[]> => {
  let notes
  try {
    notes = await readNotes(neon(url), [slug])
  } catch (error) {
    console.log(`${indent}! notes not checked — ${describe(error)}`)
    return []
  }
  if (notes === null) return []
  const lost = notesLostBy(notes, before, after)
  if (!lost.length) {
    console.log(`${indent}✓ ${notes.length} note(s) here, none losing their lines`)
    return []
  }
  console.log(`${indent}⚠ ${lost.length} of ${notes.length} note(s) would lose their lines (they keep showing them):`)
  for (const note of lost) console.log(`${indent}   ${JSON.stringify(note.texts[0])}`)
  return lost
}
