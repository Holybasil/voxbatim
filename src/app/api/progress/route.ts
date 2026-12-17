/**
 * Where the playhead was, per episode. Read all, write one.
 *
 * Same shape as `/api/units`: `requireUser` first, nothing reads a cookie itself, and a storage
 * failure is a **503, never a 500 and never a crash**.
 *
 * **This endpoint is optional to the product in a way `/api/units` is not.** A unit that fails to
 * save is lost work and the reader is told so. A progress write that fails costs one scrub. So the
 * client never blocks on it, never surfaces an error for it, and an episode plays identically when
 * every request here 401s or 503s.
 */
import { PROGRESS_COLUMNS, db, toProgress } from "@/lib/db"
import { parseProgressPayload } from "@/lib/progress-payload"
import { requireUser, unavailable } from "@/lib/require-user"

/** `session.ts`, reached through `requireUser`, uses `node:crypto`. See `/api/session`. */
export const runtime = "nodejs"

/** Matches `episode_progress_key` in `scripts/lib/schema.mjs`. A mismatch is a loud Postgres error. */
const CONFLICT_TARGET = "(user_id, slug)"

/**
 * Every episode with a stored position.
 *
 * All of them in one request rather than one per episode: the home page needs the whole set to draw
 * its bars, and the episode page needs exactly one — which it can take from the same response. At
 * three episodes the difference is theoretical; the shape is chosen so it stays one request at thirty.
 */
export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    const rows = await db().query(
      `select ${PROGRESS_COLUMNS} from episode_progress where user_id = $1 order by updated_at desc`,
      [auth.userId],
    )
    return Response.json({ progress: rows.map(toProgress) })
  } catch (error) {
    return unavailable("progress", error)
  }
}

/**
 * Upsert one episode's position. Last write wins, deliberately.
 *
 * There is no tombstone and no merge here, unlike units. Two devices playing the same episode
 * disagree constantly, and the newer position is simply the right answer — there is nothing for a
 * conflict rule to protect, because nothing was authored.
 *
 * `updated_at` is stamped by the server rather than sent, so a device with a wrong clock cannot
 * pin its own position as permanently newest.
 */
export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  let body: unknown = null
  try {
    body = await request.json()
  } catch {
    // Falls through to the same rejection an unusable body gets.
  }

  const progress = parseProgressPayload(body)
  if (!progress) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const rows = await db().query(
      `insert into episode_progress (user_id, slug, position_seconds, duration_seconds, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict ${CONFLICT_TARGET} do update set
         position_seconds = excluded.position_seconds,
         duration_seconds = coalesce(excluded.duration_seconds, episode_progress.duration_seconds),
         updated_at = now()
       returning ${PROGRESS_COLUMNS}`,
      [auth.userId, progress.slug, progress.positionSeconds, progress.durationSeconds],
    )
    return Response.json({ progress: rows.map(toProgress) })
  } catch (error) {
    return unavailable("progress", error)
  }
}
