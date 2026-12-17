import { NOTE_COLUMNS, db, toNote } from "@/lib/db"
import { parseNoteBodyPayload, parseNotePayload } from "@/lib/note-payload"
import { requireUser, unavailable } from "@/lib/require-user"
import { parseIdPayload } from "@/lib/units-payload"

export const runtime = "nodejs"

const body = async (request: Request) => {
  try {
    return await request.json()
  } catch {
    return null
  }
}

const unusable = () => Response.json({ error: "unusable payload" }, { status: 400 })

const gone = () => Response.json({ error: "no such note" }, { status: 404 })

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    const rows = await db().query(
      `select ${NOTE_COLUMNS} from knowledge_notes where user_id = $1 and deleted_at is null order by created_at desc`,
      [auth.userId],
    )
    return Response.json({ notes: rows.map(toNote) })
  } catch (error) {
    return unavailable("notes", error)
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const note = parseNotePayload(await body(request))
  if (!note) return unusable()

  try {
    const rows = await db().query(
      `with kept as (
         insert into knowledge_notes (id, user_id, slug, first_occurrence, lines, body)
         values ($1, $2, $3, $4, $5::jsonb, $6)
         on conflict (id) do update set
           first_occurrence = excluded.first_occurrence,
           lines = excluded.lines,
           body = excluded.body,
           updated_at = now()
         where knowledge_notes.user_id = excluded.user_id
           and knowledge_notes.slug = excluded.slug
           and knowledge_notes.deleted_at is null
         returning ${NOTE_COLUMNS}
       ), absorbed as (
         update knowledge_notes set deleted_at = now(), updated_at = now()
         where user_id = $2 and slug = $3 and deleted_at is null
           and id = any($7::text[]) and id <> $1
           and exists (select 1 from kept)
         returning id
       )
       select * from kept`,
      [note.id, auth.userId, note.slug, note.firstOccurrence, JSON.stringify(note.lines), note.body, note.absorb],
    )
    return rows.length ? Response.json({ note: toNote(rows[0]) }) : gone()
  } catch (error) {
    return unavailable("notes", error)
  }
}

export const PATCH = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const change = parseNoteBodyPayload(await body(request))
  if (!change) return unusable()

  try {
    const rows = await db().query(
      `update knowledge_notes set body = $3, updated_at = now()
       where id = $1 and user_id = $2 and deleted_at is null
       returning ${NOTE_COLUMNS}`,
      [change.id, auth.userId, change.body],
    )
    return rows.length ? Response.json({ note: toNote(rows[0]) }) : gone()
  } catch (error) {
    return unavailable("notes", error)
  }
}

export const DELETE = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const id = parseIdPayload(await body(request))
  if (!id) return unusable()

  try {
    const rows = await db().query(
      `update knowledge_notes set deleted_at = now(), updated_at = now()
       where id = $1 and user_id = $2 and deleted_at is null
       returning id`,
      [id, auth.userId],
    )
    return rows.length ? Response.json({ id }) : gone()
  } catch (error) {
    return unavailable("notes", error)
  }
}
