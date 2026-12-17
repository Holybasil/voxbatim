import { describe, expect, it } from "vitest"

import { type PushEnv, RECEIPT_GRACE_MS, badgeFor, deviceName, pushMenu, syncAction } from "./push-state"

const env = (over: Partial<PushEnv> = {}): PushEnv => ({
  standalone: true,
  supported: true,
  permission: "granted",
  ...over,
})

describe("pushMenu", () => {
  it("is hidden in a Safari tab, signed out, and where push does not exist", () => {
    expect(pushMenu(env({ standalone: false }), { optedOut: false, subscribed: false })).toEqual({ kind: "hidden" })
    expect(pushMenu(env({ supported: false }), { optedOut: false, subscribed: false })).toEqual({ kind: "hidden" })
  })

  it("is an off switch before anything was asked", () => {
    expect(pushMenu(env({ permission: "default" }), { optedOut: false, subscribed: false })).toEqual({
      kind: "toggle",
      on: false,
    })
  })

  it("is on once this device is subscribed", () => {
    expect(pushMenu(env(), { optedOut: false, subscribed: true })).toEqual({ kind: "toggle", on: true })
  })

  it("is off after turning it off, though the system still allows it", () => {
    expect(pushMenu(env(), { optedOut: true, subscribed: false })).toEqual({ kind: "toggle", on: false })
    expect(pushMenu(env(), { optedOut: true, subscribed: true })).toEqual({ kind: "toggle", on: false })
  })

  it("points to Settings once the system refused", () => {
    expect(pushMenu(env({ permission: "denied" }), { optedOut: false, subscribed: false })).toEqual({ kind: "denied" })
  })
})

const now = Date.parse("2026-12-02T09:00:00Z")
const server = (over = {}) => ({ exists: true, lastSentAt: null, lastReceiptAt: null, ...over })
const local = { endpoint: "https://web.push.apple.com/a" }

describe("syncAction", () => {
  it("does nothing where the menu would not show", () => {
    expect(syncAction({ env: env({ standalone: false }), optedOut: false, local: null, server: null, now })).toBe(
      "none",
    )
  })

  it("subscribes again silently when the subscription is gone and the system still allows it", () => {
    expect(syncAction({ env: env(), optedOut: false, local: null, server: null, now })).toBe("subscribe")
  })

  it("never subscribes without permission", () => {
    expect(syncAction({ env: env({ permission: "default" }), optedOut: false, local: null, server: null, now })).toBe(
      "none",
    )
    expect(syncAction({ env: env({ permission: "denied" }), optedOut: false, local: null, server: null, now })).toBe(
      "none",
    )
  })

  it("signing out and back in does not subscribe again", () => {
    expect(syncAction({ env: env(), optedOut: true, local: null, server: null, now })).toBe("none")
  })

  it("after another account signed in, a subscription left behind is removed", () => {
    expect(syncAction({ env: env(), optedOut: true, local, server: server(), now })).toBe("unsubscribe")
  })

  it("subscribes afresh when the server does not have this address (a send found it gone, or the save was lost)", () => {
    expect(syncAction({ env: env(), optedOut: false, local, server: server({ exists: false }), now })).toBe(
      "resubscribe",
    )
  })

  it("does nothing when the server could not be asked", () => {
    expect(syncAction({ env: env(), optedOut: false, local, server: null, now })).toBe("none")
  })

  it("subscribes afresh when a send with a receipt went unanswered", () => {
    const lastSentAt = new Date(now - RECEIPT_GRACE_MS - 1).toISOString()
    expect(syncAction({ env: env(), optedOut: false, local, server: server({ lastSentAt }), now })).toBe("resubscribe")
    expect(
      syncAction({
        env: env(),
        optedOut: false,
        local,
        server: server({ lastSentAt, lastReceiptAt: new Date(now - 2 * RECEIPT_GRACE_MS).toISOString() }),
        now,
      }),
    ).toBe("resubscribe")
  })

  it("waits a while for a receipt still on its way", () => {
    const lastSentAt = new Date(now - 60_000).toISOString()
    expect(syncAction({ env: env(), optedOut: false, local, server: server({ lastSentAt }), now })).toBe("none")
  })

  it("an answered send changes nothing", () => {
    const lastSentAt = new Date(now - 2 * RECEIPT_GRACE_MS).toISOString()
    const lastReceiptAt = new Date(now - 2 * RECEIPT_GRACE_MS + 3000).toISOString()
    expect(syncAction({ env: env(), optedOut: false, local, server: server({ lastSentAt, lastReceiptAt }), now })).toBe(
      "none",
    )
  })

  it("sends without a receipt never make it subscribe again, since they leave no send time", () => {
    expect(syncAction({ env: env(), optedOut: false, local, server: server(), now })).toBe("none")
  })
})

describe("badgeFor", () => {
  it("shows the unseen count while notifications are on here", () => {
    expect(badgeFor({ optedOut: false, permission: "granted", count: 2 })).toBe(2)
  })
  it("is cleared after turning it off, and without permission", () => {
    expect(badgeFor({ optedOut: true, permission: "granted", count: 2 })).toBe(0)
    expect(badgeFor({ optedOut: false, permission: "default", count: 1 })).toBe(0)
  })
})

describe("deviceName", () => {
  it("tells an iPad, which says it is a Mac, by its touch screen", () => {
    const desktop = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"
    expect(deviceName(desktop, 5)).toBe("iPad")
    expect(deviceName(desktop, 0)).toBe("Mac")
  })
  it("names an iPhone", () => {
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15", 5)).toBe("iPhone")
  })
  it("calls anything else Other", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0)).toBe("Other")
  })
})
