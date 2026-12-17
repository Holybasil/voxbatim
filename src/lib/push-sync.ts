import { useNotices } from "@/stores/notices"
import { usePushDevice } from "@/stores/push"

import { json, request } from "./pull"
import {
  currentPermission,
  isStandalone,
  localSubscription,
  pushSupported,
  readOptedOut,
  readOwner,
  setBadge,
  subscribe,
  subscriptionBody,
  writeOptedOut,
  writeOwner,
} from "./push-client"
import { type ServerState, syncAction } from "./push-state"
import { getQueryClient } from "./query-client"

const PUSH_STATUS_KEY = "push-status"

const saveRemote = (subscription: PushSubscription) =>
  request("/api/push/subscription", json("POST", subscriptionBody(subscription)))

const deleteRemote = (endpoint: string) =>
  request("/api/push/subscription", json("DELETE", { endpoint })).catch(() => undefined)

const isServerState = (value: unknown): value is ServerState =>
  typeof value === "object" && value !== null && typeof (value as ServerState).exists === "boolean"

const readServer = (endpoint: string) =>
  getQueryClient().fetchQuery({
    queryKey: [PUSH_STATUS_KEY, endpoint],
    queryFn: async () => {
      const answer = await request("/api/push/status", json("POST", { endpoint }))
      if (!isServerState(answer)) throw new Error("unusable push status")
      return answer
    },
    staleTime: 0,
  })

const refreshDevice = async () => {
  const supported = pushSupported()
  const local = supported ? await localSubscription().catch(() => null) : null
  usePushDevice.getState().update({
    checked: true,
    supported,
    standalone: isStandalone(),
    permission: currentPermission(),
    subscribed: local !== null,
    optedOut: readOptedOut(),
  })
}

const unsubscribeHere = async () => {
  const local = await localSubscription().catch(() => null)
  if (!local) return
  await local.unsubscribe().catch(() => false)
  await deleteRemote(local.endpoint)
}

export const forgetDevice = async () => {
  if (!pushSupported()) return
  writeOptedOut(true)
  writeOwner(null)
  await unsubscribeHere()
  await setBadge(0)
  await refreshDevice()
}

const reportFailure = () =>
  useNotices.getState().reportBroken({
    id: "push",
    pathname: window.location.pathname,
    message: "Couldn’t turn on notifications.",
    retry: null,
  })

export const turnOn = (account: string) => {
  const { update } = usePushDevice.getState()
  update({ busy: true })
  return subscribe()
    .then(async subscription => {
      try {
        await saveRemote(subscription)
        await request("/api/push/confirm", json("POST", { endpoint: subscription.endpoint }))
      } catch (error) {
        await subscription.unsubscribe().catch(() => false)
        await deleteRemote(subscription.endpoint)
        throw error
      }
      writeOptedOut(false)
      writeOwner(account)
    })
    .catch(error => {
      if (currentPermission() !== "denied") {
        console.error("push on:", error)
        reportFailure()
      }
    })
    .then(refreshDevice)
    .finally(() => update({ busy: false }))
}

export const turnOff = async () => {
  const { update } = usePushDevice.getState()
  update({ busy: true })
  try {
    await forgetDevice()
  } finally {
    update({ busy: false })
  }
}

let syncing: Promise<void> | null = null

const runSync = async (account: string) => {
  if (!pushSupported() || !isStandalone()) return
  const owner = readOwner()
  if (owner && owner !== account) await forgetDevice()

  const permission = currentPermission()
  const optedOut = readOptedOut()
  const local = await localSubscription()
  const server = local && !optedOut && permission === "granted" ? await readServer(local.endpoint) : null
  const action = syncAction({
    env: { standalone: true, supported: true, permission },
    optedOut,
    local,
    server,
    now: Date.now(),
  })

  if (action === "subscribe") {
    await saveRemote(await subscribe())
    writeOwner(account)
  } else if (action === "resubscribe" && local) {
    await local.unsubscribe()
    await deleteRemote(local.endpoint)
    await saveRemote(await subscribe())
    writeOwner(account)
  } else if (action === "unsubscribe") {
    await unsubscribeHere()
  }
}

export const syncDevice = (account: string) => {
  syncing ??= runSync(account)
    .catch(error => console.error("push sync:", error))
    .then(refreshDevice)
    .finally(() => {
      syncing = null
    })
  return syncing
}
