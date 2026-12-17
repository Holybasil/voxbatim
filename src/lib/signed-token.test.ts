import { createHmac, randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"

import { signToken, verifyToken } from "./signed-token"

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab"
const OTHER_SECRET = "ffffffffffffffffffffffffffffffffffffffffffff"
const NOW = 1_800_000_000_000
const EXP = NOW + 1_000_000
const SIG = randomBytes(32).toString("base64url")

const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url")
const signRaw = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url")

describe("signToken / verifyToken", () => {
  it("round-trips the claims", () => {
    const token = signToken(SECRET, { typ: "session", exp: EXP, sub: "123" })
    expect(verifyToken(SECRET, token, NOW, "session")).toEqual({ typ: "session", exp: EXP, sub: "123" })
  })

  it("accepts the instant before expiry and rejects the instant of it", () => {
    const token = signToken(SECRET, { typ: "session", exp: EXP })
    expect(verifyToken(SECRET, token, EXP - 1, "session")).not.toBeNull()
    expect(verifyToken(SECRET, token, EXP, "session")).toBeNull()
  })

  it("rejects a token of another type signed with the same secret", () => {
    const token = signToken(SECRET, { typ: "oauth", exp: EXP })
    expect(verifyToken(SECRET, token, NOW, "session")).toBeNull()
  })

  it("rejects edited claims under the original signature", () => {
    const [, signature] = signToken(SECRET, { typ: "session", exp: EXP, sub: "a" }).split(".")
    const edited = `${encode({ typ: "session", exp: EXP, sub: "b" })}.${signature}`
    expect(verifyToken(SECRET, edited, NOW, "session")).toBeNull()
  })

  it("rejects a token signed with another secret", () => {
    expect(verifyToken(OTHER_SECRET, signToken(SECRET, { typ: "session", exp: EXP }), NOW, "session")).toBeNull()
  })

  it("rejects everything when the secret is missing, including a token keyed on the empty string", () => {
    const payload = encode({ typ: "session", exp: EXP })
    expect(verifyToken("", `${payload}.${signRaw("", payload)}`, NOW, "session")).toBeNull()
    expect(verifyToken("", signToken(SECRET, { typ: "session", exp: EXP }), NOW, "session")).toBeNull()
  })

  it("rejects the passphrase-era token format", () => {
    const legacy = `${EXP}.${signRaw(SECRET, String(EXP))}`
    expect(verifyToken(SECRET, legacy, NOW, "session")).toBeNull()
  })

  it.each([
    ["empty", ""],
    ["no separator", "abc"],
    ["two separators", `a.b.${SIG}`],
    ["payload only", `${encode({ typ: "session", exp: EXP })}.`],
    ["signature only", `.${SIG}`],
    ["payload with padding", `${encode({ typ: "session", exp: EXP })}=.${SIG}`],
    ["signature too short", `${encode({ typ: "session", exp: EXP })}.${randomBytes(16).toString("base64url")}`],
    ["signature not base64url", `${encode({ typ: "session", exp: EXP })}.!!!!!!!!`],
    ["nothing at all", "."],
  ])("rejects a malformed token (%s) without throwing", (_label, token) => {
    expect(() => verifyToken(SECRET, token, NOW, "session")).not.toThrow()
    expect(verifyToken(SECRET, token, NOW, "session")).toBeNull()
  })

  it.each([
    ["not JSON", Buffer.from("not json").toString("base64url")],
    ["an array", encode([1, 2])],
    ["null", encode(null)],
    ["missing expiry", encode({ typ: "session" })],
    ["string expiry", encode({ typ: "session", exp: String(EXP) })],
    ["fractional expiry", encode({ typ: "session", exp: EXP + 0.5 })],
  ])("rejects a correctly signed payload that is %s", (_label, payload) => {
    expect(verifyToken(SECRET, `${payload}.${signRaw(SECRET, payload)}`, NOW, "session")).toBeNull()
  })

  it("rejects a non-string token", () => {
    expect(verifyToken(SECRET, undefined, NOW, "session")).toBeNull()
    expect(verifyToken(SECRET, 42, NOW, "session")).toBeNull()
  })

  it("refuses to sign without a secret or with a nonsensical expiry", () => {
    expect(() => signToken("", { typ: "session", exp: EXP })).toThrow()
    for (const exp of [Number.NaN, Number.POSITIVE_INFINITY, NOW + 0.5, -1, 0]) {
      expect(() => signToken(SECRET, { typ: "session", exp })).toThrow()
    }
  })
})
