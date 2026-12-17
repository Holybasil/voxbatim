import { describe, expect, it } from "vitest"

import { isLanMarkHost, isLanSignInRequest, isLanWriteAllowed, parseLanAccount } from "./lan-sign-in"

const LAN_HOSTNAME = "my-mac.local"
const LAN_HOST = `${LAN_HOSTNAME}:3001`
const DEV_ON = { NODE_ENV: "development", DEV_LAN_SIGN_IN: "1", NEXT_PUBLIC_DEV_LAN_HOST: LAN_HOSTNAME }
const ACCOUNT = { sub: "111", email: "me@example.com", name: "Me", picture: "https://x/p" }

describe("isLanSignInRequest", () => {
  it("is on for the LAN host in development with the switch on", () => {
    expect(isLanSignInRequest(DEV_ON, LAN_HOST)).toBe(true)
  })

  it.each(["my-mac.local:3002", "my-mac.local:3000", "my-mac.local", "localhost:3001", null, ""])(
    "is off for host %s",
    host => {
      expect(isLanSignInRequest(DEV_ON, host)).toBe(false)
    },
  )

  it.each(["production", "test", undefined])("is off when NODE_ENV is %s", value => {
    expect(isLanSignInRequest({ ...DEV_ON, NODE_ENV: value }, LAN_HOST)).toBe(false)
  })

  it.each([undefined, "", "0", "true", "yes", " 1", "1 "])("is off when the switch is %s", value => {
    expect(isLanSignInRequest({ ...DEV_ON, DEV_LAN_SIGN_IN: value }, LAN_HOST)).toBe(false)
  })
})

describe("isLanSignInRequest without a LAN host", () => {
  it.each([undefined, ""])("is off for every host when the name is %s", value => {
    for (const host of [LAN_HOST, ":3001", "undefined:3001"]) {
      expect(isLanSignInRequest({ ...DEV_ON, NEXT_PUBLIC_DEV_LAN_HOST: value }, host)).toBe(false)
    }
  })
})

describe("parseLanAccount", () => {
  it("reads a recorded account, without an account id when it was written before accounts", () => {
    expect(parseLanAccount(JSON.stringify(ACCOUNT))).toEqual({ ...ACCOUNT, account: null })
    expect(parseLanAccount(JSON.stringify({ ...ACCOUNT, account: "acc-1" }))).toEqual({ ...ACCOUNT, account: "acc-1" })
  })

  it("keeps only the identity's fields", () => {
    expect(parseLanAccount(JSON.stringify({ ...ACCOUNT, extra: 1 }))).toEqual({ ...ACCOUNT, account: null })
  })

  it.each([
    null,
    "",
    "{",
    "null",
    "[]",
    '"me"',
    JSON.stringify({ ...ACCOUNT, sub: "" }),
    JSON.stringify({ ...ACCOUNT, email: "" }),
    JSON.stringify({ ...ACCOUNT, sub: 111 }),
    JSON.stringify({ ...ACCOUNT, name: undefined }),
    JSON.stringify({ ...ACCOUNT, picture: null }),
  ])("treats %s as no account", raw => {
    expect(parseLanAccount(raw)).toBeNull()
  })
})

describe("isLanWriteAllowed", () => {
  it.each(["GET", "HEAD"])("lets %s through without an Origin", method => {
    expect(isLanWriteAllowed(method, null, LAN_HOST)).toBe(true)
  })

  it("accepts a write whose Origin is the LAN host", () => {
    expect(isLanWriteAllowed("POST", `http://${LAN_HOST}`, LAN_HOST)).toBe(true)
  })

  it.each([
    null,
    "",
    "http://localhost:3001",
    "http://my-mac.local:3002",
    "https://evil.example",
    `http://${LAN_HOST}.evil.example`,
    "not a url",
  ])("refuses a write with Origin %s", origin => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(isLanWriteAllowed(method, origin, LAN_HOST)).toBe(false)
    }
  })
})

describe("isLanMarkHost", () => {
  it("shows on the LAN hostname whatever the port", () => {
    expect(isLanMarkHost("my-mac.local", LAN_HOSTNAME)).toBe(true)
  })

  it.each(["localhost", "podcast.example", "my-mac.local.evil.example", ""])("hides on %s", hostname => {
    expect(isLanMarkHost(hostname, LAN_HOSTNAME)).toBe(false)
  })

  it("hides everywhere when no LAN host is set", () => {
    expect(isLanMarkHost("", "")).toBe(false)
    expect(isLanMarkHost("localhost", undefined)).toBe(false)
  })
})
