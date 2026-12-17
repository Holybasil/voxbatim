import { describe, expect, it } from "vitest"

import { accountChanged, accountOf, isMe, meStateOf } from "./me"

const ME = { sub: "111", email: "me@example.com", name: "Me", picture: "" }

describe("isMe", () => {
  it("accepts the session answer and refuses anything short of it", () => {
    expect(isMe(ME)).toBe(true)
    expect(isMe({ ...ME, sub: "" })).toBe(false)
    expect(isMe({ ...ME, email: 1 })).toBe(false)
    expect(isMe(null)).toBe(false)
  })
})

describe("meStateOf", () => {
  it("is unknown until the session has answered, and signed out only on a 401", () => {
    expect(meStateOf(undefined)).toEqual({ status: "unknown" })
    expect(meStateOf(null)).toEqual({ status: "signed-out" })
    expect(meStateOf(ME)).toEqual({ status: "signed-in", me: ME })
  })
})

describe("accountChanged", () => {
  it("clears the cache when another account, or nobody, is now signed in", () => {
    expect(accountChanged("111", accountOf(meStateOf({ ...ME, sub: "222" })))).toBe(true)
    expect(accountChanged("111", accountOf(meStateOf(null)))).toBe(true)
  })

  it("keeps it for the same account, while unknown, and on first sight", () => {
    expect(accountChanged("111", accountOf(meStateOf(ME)))).toBe(false)
    expect(accountChanged("111", accountOf(meStateOf(undefined)))).toBe(false)
    expect(accountChanged(null, accountOf(meStateOf(ME)))).toBe(false)
  })
})
