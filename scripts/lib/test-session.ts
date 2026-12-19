import { createHmac } from "node:crypto"

export const SESSION_COOKIE_NAME = "voxbatim_session"

const FIELDS = ["sub", "email", "name", "picture"]

export const signTestSession = (secret, identity, expiresAtMs) => {
  if (!secret) throw new Error("AUTH_SECRET is not set")
  if (!identity || FIELDS.some(key => typeof identity[key] !== "string" || (key !== "picture" && !identity[key]))) {
    throw new Error(`the account needs ${FIELDS.join(", ")}`)
  }
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0) throw new Error("expiry must be a positive integer of ms")
  const { sub, email, name, picture } = identity
  const claims = { typ: "session", v: 2, sub, email, name, picture, exp: expiresAtMs }
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url")
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`
}

export const testStorageState = (token, expiresAtMs) => ({
  cookies: [
    {
      name: SESSION_COOKIE_NAME,
      value: token,
      domain: "localhost",
      path: "/",
      expires: expiresAtMs / 1000,
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    },
  ],
  origins: [],
})
