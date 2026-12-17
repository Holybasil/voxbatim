import "server-only"

import type { Identity, Session } from "./auth-config"
import { signToken, verifyToken } from "./signed-token"

export const SESSION_COOKIE_NAME = "voxbatim_session"

export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60

export const sessionExpiryFrom = (nowMs: number) => nowMs + SESSION_MAX_AGE_SECONDS * 1000

export const signSession = (
  secret: string,
  user: Identity & { account?: string | null },
  expiresAtMs: number,
): string =>
  signToken(secret, {
    typ: "session",
    v: 2,
    sub: user.sub,
    email: user.email,
    name: user.name,
    picture: user.picture,
    ...(user.account ? { account: user.account } : {}),
    exp: expiresAtMs,
  })

export const verifySession = (secret: string, token: unknown, nowMs: number): Session | null => {
  const claims = verifyToken(secret, token, nowMs, "session")
  if (!claims || claims.v !== 2) return null
  const { sub, email, name, picture, account } = claims
  if (typeof sub !== "string" || !sub) return null
  if (typeof email !== "string" || !email) return null
  if (typeof name !== "string" || typeof picture !== "string") return null
  return { sub, email, name, picture, account: typeof account === "string" && account ? account : null }
}

const yearCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV !== "development",
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_MAX_AGE_SECONDS,
})

export const sessionCookieOptions = yearCookieOptions

export const lanSignedOutCookieOptions = yearCookieOptions
