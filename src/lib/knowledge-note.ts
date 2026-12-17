export interface NoteLine {
  text: string
  zh: string | null
}

export interface KnowledgeNote {
  id: string
  slug: string
  firstOccurrence: number
  lines: NoteLine[]
  body: string
  createdAt: string
  updatedAt: string
}

export const noteAnchor = (note: Pick<KnowledgeNote, "lines" | "firstOccurrence">) => ({
  texts: note.lines.map(line => line.text),
  firstOccurrence: note.firstOccurrence,
})

const isLine = (value: unknown): value is NoteLine => {
  if (typeof value !== "object" || value === null) return false
  const line = value as Record<string, unknown>
  return typeof line.text === "string" && (line.zh === null || typeof line.zh === "string")
}

export const isKnowledgeNote = (value: unknown): value is KnowledgeNote => {
  if (typeof value !== "object" || value === null) return false
  const note = value as Record<string, unknown>
  return (
    typeof note.id === "string" &&
    typeof note.slug === "string" &&
    Number.isInteger(note.firstOccurrence) &&
    Array.isArray(note.lines) &&
    note.lines.length > 0 &&
    note.lines.every(isLine) &&
    typeof note.body === "string" &&
    typeof note.createdAt === "string" &&
    typeof note.updatedAt === "string"
  )
}
