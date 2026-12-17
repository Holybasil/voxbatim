interface ProposedNotification {
  tag?: string
  data?: { id?: unknown } | null
}

interface DeclarativePush {
  web_push?: number
  notification?: { title?: string; body?: string; navigate?: string; tag?: string; data?: { id?: unknown } }
}

interface PushEventLike {
  notification?: ProposedNotification
  data: { json(): unknown } | null
  waitUntil(promise: Promise<unknown>): void
}

interface NotificationClickLike {
  notification: Notification
  waitUntil(promise: Promise<unknown>): void
}

interface WorkerScope {
  registration: ServiceWorkerRegistration
  clients: { openWindow(url: string): Promise<unknown> }
  addEventListener(type: "push", listener: (event: PushEventLike) => void): void
  addEventListener(type: "notificationclick", listener: (event: NotificationClickLike) => void): void
}

const worker = self as unknown as WorkerScope

const RECEIPT_TIMEOUT_MS = 4000

const closeOlder = async (tag: string | undefined) => {
  if (!tag) return
  const shown = await worker.registration.getNotifications({ tag })
  shown.forEach(notification => notification.close())
}

const sendReceipt = async (id: unknown) => {
  if (typeof id !== "string") return
  const subscription = await worker.registration.pushManager.getSubscription()
  if (!subscription) return
  await fetch("/api/push/receipt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: subscription.endpoint, id }),
    signal: AbortSignal.timeout(RECEIPT_TIMEOUT_MS),
  })
}

const readPayload = (event: PushEventLike): DeclarativePush | null => {
  try {
    return (event.data?.json() as DeclarativePush) ?? null
  } catch {
    return null
  }
}

worker.addEventListener("push", event => {
  const proposed = event.notification
  if (proposed) {
    event.waitUntil(
      Promise.allSettled([closeOlder(proposed.tag), sendReceipt(proposed.data?.id)]).then(() => undefined),
    )
    return
  }
  const notification = readPayload(event)?.notification
  if (!notification?.title) return
  event.waitUntil(
    closeOlder(notification.tag)
      .catch(() => undefined)
      .then(() =>
        worker.registration.showNotification(notification.title ?? "", {
          body: notification.body,
          tag: notification.tag,
          data: { navigate: notification.navigate },
        }),
      )
      .then(() => sendReceipt(notification.data?.id))
      .catch(() => undefined),
  )
})

worker.addEventListener("notificationclick", event => {
  event.notification.close()
  const target = (event.notification.data as { navigate?: unknown } | null)?.navigate
  if (typeof target === "string") event.waitUntil(worker.clients.openWindow(target))
})
