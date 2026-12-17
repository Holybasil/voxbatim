const PUSH_TTL_SECONDS = 86400

interface PushContent {
  topic: string
  title: string
  body: string
  url: string
  badge: number | null
  id: string
  mutable: boolean
}

export const pushPayload = ({ topic, title, body, url, badge, id, mutable }: PushContent) => ({
  web_push: 8030,
  notification: { title, body, navigate: url, tag: topic, data: { id } },
  ...(typeof badge === "number" ? { app_badge: badge } : {}),
  ...(mutable ? { mutable: true } : {}),
})

export const pushOptions = (topic: string) => ({
  TTL: PUSH_TTL_SECONDS,
  urgency: "normal" as const,
  topic,
  timeout: 10000,
})
