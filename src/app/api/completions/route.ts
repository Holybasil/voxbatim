import { parseCompletionPayload } from "@/lib/completion-payload"
import { COMPLETION_COLUMNS, db, toCompletion } from "@/lib/db"
import { requireUser, unavailable } from "@/lib/require-user"

export const runtime = "nodejs"

const CONFLICT_TARGET = "(user_id, slug)"

const all = async (userId: string) =>
  await db().query(
    `select ${COMPLETION_COLUMNS} from episode_completions where user_id = $1 order by finished_at desc`,
    [userId],
  )

const body = async (request: Request) => {
  try {
    return await request.json()
  } catch {
    return null
  }
}

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    return Response.json({ completions: (await all(auth.userId)).map(toCompletion) })
  } catch (error) {
    return unavailable("completions", error)
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const completion = parseCompletionPayload(await body(request))
  if (!completion) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    await db().query(
      `insert into episode_completions (user_id, slug)
       values ($1, $2)
       on conflict ${CONFLICT_TARGET} do nothing`,
      [auth.userId, completion.slug],
    )
    return Response.json({ completions: (await all(auth.userId)).map(toCompletion) })
  } catch (error) {
    return unavailable("completions", error)
  }
}

export const DELETE = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  const completion = parseCompletionPayload(await body(request))
  if (!completion) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    await db().query("delete from episode_completions where user_id = $1 and slug = $2", [auth.userId, completion.slug])
    return Response.json({ completions: (await all(auth.userId)).map(toCompletion) })
  } catch (error) {
    return unavailable("completions", error)
  }
}
