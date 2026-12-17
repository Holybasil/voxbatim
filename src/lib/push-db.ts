import "server-only"
import { sendNotification } from "web-push"

import { pushOptions, pushPayload } from "../../shared/push-payload.ts"
import { type Sql, iso } from "./db"
import { CONFIRM_BODY, CONFIRM_TITLE } from "./push-payload"
import type { ServerState } from "./push-state"

export interface SubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
  device: string
}

const MAX_FIELD = 2048

const field = (value: unknown, max = MAX_FIELD) =>
  typeof value === "string" && value.length > 0 && value.length <= max ? value : null

export const parseEndpoint = (body: unknown) => {
  const endpoint = field((body as { endpoint?: unknown } | null)?.endpoint)
  return endpoint && endpoint.startsWith("https://") ? endpoint : null
}

export const parseSubscription = (body: unknown): SubscriptionInput | null => {
  const endpoint = parseEndpoint(body)
  const record = body as { keys?: { p256dh?: unknown; auth?: unknown }; device?: unknown }
  const p256dh = field(record?.keys?.p256dh, 256)
  const auth = field(record?.keys?.auth, 256)
  const device = field(record?.device, 32)
  return endpoint && p256dh && auth && device ? { endpoint, p256dh, auth, device } : null
}

export const saveSubscription = async (sql: Sql, userId: string, origin: string, input: SubscriptionInput) => {
  await sql.query(
    `insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, origin, device)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (endpoint) do update set
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       origin = excluded.origin,
       device = excluded.device,
       created_at = case when push_subscriptions.user_id = excluded.user_id
         then push_subscriptions.created_at else now() end,
       updated_at = now(),
       last_push_id = null,
       last_sent_at = null,
       last_receipt_at = null,
       last_error = null`,
    [crypto.randomUUID(), userId, input.endpoint, input.p256dh, input.auth, origin, input.device],
  )
}

const deleteSubscription = async (sql: Sql, endpoint: string) => {
  await sql.query("delete from push_subscriptions where endpoint = $1", [endpoint])
}

export const deleteOwnSubscription = async (sql: Sql, userId: string, endpoint: string) => {
  await sql.query("delete from push_subscriptions where endpoint = $1 and user_id = $2", [endpoint, userId])
}

export const readSubscriptionState = async (sql: Sql, userId: string, endpoint: string): Promise<ServerState> => {
  const rows = await sql.query(
    "select last_sent_at, last_receipt_at from push_subscriptions where endpoint = $1 and user_id = $2",
    [endpoint, userId],
  )
  const row = rows[0]
  if (!row) return { exists: false, lastSentAt: null, lastReceiptAt: null }
  return {
    exists: true,
    lastSentAt: row.last_sent_at === null ? null : iso(row.last_sent_at),
    lastReceiptAt: row.last_receipt_at === null ? null : iso(row.last_receipt_at),
  }
}

export const recordReceipt = async (sql: Sql, endpoint: string, pushId: string) => {
  await sql.query("update push_subscriptions set last_receipt_at = now() where endpoint = $1 and last_push_id = $2", [
    endpoint,
    pushId,
  ])
}

const vapidDetails = () => {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT
  if (!publicKey || !privateKey || !subject) throw new Error("VAPID keys are not set")
  return { publicKey, privateKey, subject }
}

export type ConfirmOutcome = "sent" | "missing" | "gone"

export const sendConfirmation = async (sql: Sql, userId: string, endpoint: string): Promise<ConfirmOutcome> => {
  const rows = await sql.query(
    "select endpoint, p256dh, auth, origin from push_subscriptions where endpoint = $1 and user_id = $2",
    [endpoint, userId],
  )
  const row = rows[0]
  if (!row) return "missing"
  const payload = pushPayload({
    topic: "confirm",
    title: CONFIRM_TITLE,
    body: CONFIRM_BODY,
    url: `${String(row.origin)}/`,
    badge: null,
    id: crypto.randomUUID(),
    mutable: false,
  })
  try {
    await sendNotification(
      { endpoint: String(row.endpoint), keys: { p256dh: String(row.p256dh), auth: String(row.auth) } },
      JSON.stringify(payload),
      { ...pushOptions("confirm"), vapidDetails: vapidDetails() },
    )
    return "sent"
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode
    if (status === 404 || status === 410) {
      await deleteSubscription(sql, endpoint)
      return "gone"
    }
    throw error
  }
}
