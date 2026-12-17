import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { SESSION_COOKIE_NAME, signTestSession, testStorageState } from "./test-session.mjs"

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab"
const EXPIRES = 1_800_000_000_000 + 1_000_000
const USER = { sub: "111", email: "me@example.com", name: "Me", picture: "https://x/p" }
const TWIN_TOKEN =
  "eyJ0eXAiOiJzZXNzaW9uIiwidiI6Miwic3ViIjoiMTExIiwiZW1haWwiOiJtZUBleGFtcGxlLmNvbSIsIm5hbWUiOiJNZSIsInBpY3R1cmUiOiJodHRwczovL3gvcCIsImV4cCI6MTgwMDAwMTAwMDAwMH0.Mi-Cq7NbrIULtaKiHFR14TTVS2-Vlj8y_MlL0ft-NMM"

describe("signTestSession", () => {
  it("signs the same token as signSession in src/lib/session.ts", () => {
    assert.equal(signTestSession(SECRET, USER, EXPIRES), TWIN_TOKEN)
  })

  it("refuses without a secret, with an incomplete account or a bad expiry", () => {
    assert.throws(() => signTestSession("", USER, EXPIRES))
    assert.throws(() => signTestSession(SECRET, { ...USER, email: "" }, EXPIRES))
    assert.throws(() => signTestSession(SECRET, { ...USER, name: undefined }, EXPIRES))
    assert.throws(() => signTestSession(SECRET, USER, 0))
  })
})

describe("testStorageState", () => {
  it("puts the token in the app's session cookie for localhost, expiring with it", () => {
    assert.equal(SESSION_COOKIE_NAME, "voxbatim_session")
    const [cookie, ...rest] = testStorageState("token", EXPIRES).cookies
    assert.equal(rest.length, 0)
    assert.deepEqual(
      { name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path, expires: cookie.expires },
      { name: "voxbatim_session", value: "token", domain: "localhost", path: "/", expires: EXPIRES / 1000 },
    )
  })
})
