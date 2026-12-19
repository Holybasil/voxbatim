import type { NeonQueryFunction } from "@neondatabase/serverless"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { sendNotification } from "web-push"

import { pushOptions, pushPayload } from "../../shared/push-payload.ts"
import { unseenCount } from "../../shared/unseen.ts"
import { dayBounds } from "./day-record.ts"
import { addDayKey } from "./mentor-candidates.ts"
import { type SendOutcome, failureLine, pushable, sendOutcome, shouldMarkPushed } from "./push.ts"
import { LATEST_DAY, LATEST_WEEK, latestNotes } from "./unseen.ts"

type Sql = NeonQueryFunction<false, false>

const NOTE_COLUMNS = "id, kind, period, body, seen_at, pushed_at"

interface PushedEntry {
  id: string
  topic: string
  devices: number
  dryRun?: boolean
}

export interface PushReport {
  pushed: PushedEntry[]
  skipped: string[]
  failures: string[]
}

export const vapidFromEnv = env => {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = env.VAPID_PRIVATE_KEY
  const subject = env.VAPID_SUBJECT
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null
}

const nightlyRows = (sql: Sql, userId, today, topic) =>
  topic === "day"
    ? sql.query(
        `select ${NOTE_COLUMNS} from mentor_notes where user_id = $1 and kind = 'day_summary'
         and status = 'done' and period = $2`,
        [userId, addDayKey(today, -1)],
      )
    : sql.query(
        `select ${NOTE_COLUMNS} from mentor_notes where user_id = $1 and kind = 'mentor_overview'
         and status = 'done' and period = $2 and body->'week' is not null`,
        [userId, today],
      )

const LIST = new URL("../../public/podcast-folder/index.json", import.meta.url)

const episodeNames = () => {
  const list = JSON.parse(readFileSync(LIST, "utf8"))
  return new Map(list.map(entry => [String(entry.slug), String(entry.name)]))
}

const readDayStats = async (sql: Sql, userId, day) => {
  const { from, until } = dayBounds(day)
  const [listened, reviewed, shadowed] = await sql.transaction(
    [
      sql.query(
        `select slug, sum(seconds)::float8 as seconds from episode_listening
         where user_id = $1 and listened_at >= $2 and listened_at < $3
         group by slug having sum(seconds) > 0 order by seconds desc, slug`,
        [userId, from, until],
      ),
      sql.query(
        `select count(distinct (lemma_key, sense_no))::int as reviewed from review_attempts
         where user_id = $1 and applied_at is not null and session_id = $2`,
        [userId, day],
      ),
      sql.query(
        `select count(distinct (slug, sentence_text))::int as shadowed from shadow_attempts
         where user_id = $1 and created_at >= $2 and created_at < $3`,
        [userId, from, until],
      ),
    ],
    { isolationLevel: "RepeatableRead", readOnly: true },
  )
  const names = episodeNames()
  return {
    listened: listened.map(row => ({
      name: names.get(String(row.slug)) ?? String(row.slug),
      seconds: Number(row.seconds),
    })),
    reviewed: Number(reviewed[0]?.reviewed ?? 0),
    shadowed: Number(shadowed[0]?.shadowed ?? 0),
  }
}

type DayStats = Awaited<ReturnType<typeof readDayStats>>

const statsFor = async (
  sql: Sql,
  userId,
  row,
): Promise<(DayStats & { error?: undefined }) | { error: string } | null> => {
  if (row.kind !== "day_summary") return null
  try {
    return await readDayStats(sql, userId, String(row.period))
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

const testContent = (row, stats) =>
  pushable(
    { ...row, seen_at: null, pushed_at: null },
    row.kind === "day_summary" ? addDayKey(String(row.period), 1) : String(row.period),
    stats,
  )

const readBadge = async (sql: Sql, userId) => {
  const [days, weeks] = await sql.transaction([sql.query(LATEST_DAY, [userId]), sql.query(LATEST_WEEK, [userId])], {
    isolationLevel: "RepeatableRead",
    readOnly: true,
  })
  const { latestDay, latestWeek } = latestNotes(days[0], weeks[0])
  return unseenCount({ day: latestDay, week: latestWeek })
}

const sendToDevice = async ({
  sql,
  vapid,
  subscription,
  content,
  badge,
  receipt,
}: {
  sql: Sql
  vapid
  subscription
  content
  badge
  receipt: boolean
}): Promise<SendOutcome> => {
  const id = randomUUID()
  const before = receipt
    ? (
        await sql.query(
          `update push_subscriptions as target set last_push_id = $2, last_sent_at = now()
           from (select id, last_push_id, last_sent_at from push_subscriptions where id = $1) as old
           where target.id = old.id
           returning old.last_push_id as push_id, old.last_sent_at as sent_at`,
          [subscription.id, id],
        )
      )[0]
    : null
  const payload = pushPayload({
    topic: content.topic,
    title: content.title,
    body: content.body,
    url: `${subscription.origin}${content.path}`,
    badge,
    id,
    mutable: receipt,
  })
  let outcome: SendOutcome
  try {
    await sendNotification(
      { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      JSON.stringify(payload),
      { ...pushOptions(content.topic), vapidDetails: vapid },
    )
    outcome = sendOutcome(null)
  } catch (error) {
    outcome = sendOutcome(error)
  }
  if (outcome.kind === "gone") {
    await sql.query("delete from push_subscriptions where id = $1", [subscription.id])
  } else if (outcome.kind === "failed" && before) {
    await sql.query(
      `update push_subscriptions set last_error = $2, last_push_id = $3, last_sent_at = $4
       where id = $1 and last_push_id = $5`,
      [subscription.id, outcome.reason, before.push_id, before.sent_at, id],
    )
  } else if (outcome.kind === "failed") {
    await sql.query("update push_subscriptions set last_error = $2 where id = $1", [subscription.id, outcome.reason])
  } else {
    await sql.query("update push_subscriptions set last_error = null where id = $1", [subscription.id])
  }
  return outcome
}

export const pushRecaps = async ({
  sql,
  vapid,
  userId,
  today,
  topics = [],
  noteId = null,
  receipt = true,
  dryRun,
}: {
  sql: Sql
  vapid
  userId: string
  today: string
  topics?: string[]
  noteId?: string | null
  receipt?: boolean
  dryRun: boolean
}) => {
  const report: PushReport = { pushed: [], skipped: [], failures: [] }
  const rows = noteId
    ? await sql.query(`select ${NOTE_COLUMNS} from mentor_notes where id = $1 and user_id = $2`, [noteId, userId])
    : (await Promise.all(topics.map(topic => nightlyRows(sql, userId, today, topic)))).flat()
  const stats = await Promise.all(rows.map(row => statsFor(sql, userId, row)))
  const notes = rows.flatMap((row, at) => {
    if (stats[at]?.error) {
      report.failures.push(`${row.kind} ${row.period}: couldn’t read the day’s numbers: ${stats[at].error}`)
      return []
    }
    const content = noteId ? testContent(row, stats[at]) : pushable(row, today, stats[at])
    if (content) return [content]
    report.skipped.push(
      `${row.kind} ${row.period}: ` +
        (row.pushed_at !== null ? "already pushed" : row.seen_at !== null ? "already seen" : "nothing to push"),
    )
    return []
  })
  if (noteId && rows.length === 0) report.skipped.push(`note ${noteId}: not found for this user`)
  if (notes.length === 0) return report

  const subscriptions = await sql.query(
    "select id, endpoint, p256dh, auth, origin, device, created_at from push_subscriptions where user_id = $1",
    [userId],
  )
  if (subscriptions.length === 0) {
    report.skipped.push("no device has notifications on")
    return report
  }
  const badge = await readBadge(sql, userId)

  for (const content of notes) {
    if (dryRun) {
      report.pushed.push({ id: content.id, topic: content.topic, devices: subscriptions.length, dryRun: true })
      continue
    }
    const outcomes: SendOutcome[] = []
    for (const subscription of subscriptions) {
      const outcome = await sendToDevice({ sql, vapid, subscription, content, badge, receipt })
      outcomes.push(outcome)
      if (outcome.kind !== "sent")
        report.failures.push(failureLine({ device: subscription.device, createdAt: subscription.created_at }, outcome))
    }
    const delivered = outcomes.filter(outcome => outcome.kind === "sent").length
    report.pushed.push({ id: content.id, topic: content.topic, devices: delivered })
    if (!noteId && shouldMarkPushed(outcomes))
      await sql.query("update mentor_notes set pushed_at = now() where id = $1 and pushed_at is null", [content.id])
  }
  return report
}

export const describePush = (report: PushReport) =>
  [
    ...report.pushed.map(
      entry => `${entry.topic} ${entry.id}: ${entry.dryRun ? "would push to" : "pushed to"} ${entry.devices} device(s)`,
    ),
    ...report.skipped,
    ...report.failures.map(line => `failed: ${line}`),
  ].join("; ") || "nothing to push"
