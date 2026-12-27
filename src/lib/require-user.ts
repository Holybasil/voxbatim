/**
 * The single gate. Every protected route enters here and nowhere else.
 *
 * **On every request, not once at sign-in.** The cookie names a Google account, and the sign-in list
 * is read from the environment each time, so removing an address takes effect on that account's next
 * request rather than when its cookie expires. Rotating `AUTH_SECRET` still signs every device out.
 *
 * Server-only. Nothing under a "use client" boundary may import this.
 */
import { cookies } from "next/headers"
import "server-only"

import { isPausedError } from "../../shared/db-paused.ts"
import { GOOGLE } from "./account-id"
import { resolveAccount } from "./accounts-db"
import { type AuthConfig, type Identity, type Session, isAllowedEmail, readAuthConfig } from "./auth-config"
import { db } from "./db"
import { PAUSED, pausedUntil } from "./db-paused"
import { devPausedUntil } from "./dev-db-paused"
import { LAN_SIGNED_OUT_COOKIE_NAME, isLanSignInRequest, isLanWriteAllowed } from "./lan-sign-in"
import { SESSION_COOKIE_NAME, sessionCookieOptions, sessionExpiryFrom, signSession, verifySession } from "./session"

/**
 * Whether a write came from this site.
 *
 * **A missing `Origin` is allowed, and that is a decision rather than an oversight.** Every current
 * browser sends `Origin` on a cross-site POST — including a plain `<form>` submission, which is the
 * shape a CSRF attack actually takes. Its absence therefore means the request did not come from a
 * page at all, which is how `curl` reaches this API and how these routes get verified by hand. The
 * cookie is `SameSite=Lax`, so a cross-site POST would not carry it in the first place; this check
 * is the second lock, not the only one.
 *
 * A present but unparseable `Origin` is refused. Nothing legitimate sends one.
 */
export const isSameOrigin = (origin: string | null, host: string | null) => {
  if (!origin) return true
  if (!host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** Reads are exempt: `SameSite=Lax` sends the cookie on top-level navigation by design, and a GET
 * here changes nothing. Everything else is a write. */
const isWrite = (method: string) => method !== "GET" && method !== "HEAD"

export const refuseForeignOrigin = (request: Request): Response | null => {
  if (!isWrite(request.method)) return null
  if (isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return null
  return Response.json({ error: "foreign origin" }, { status: 403 })
}

export type AuthUser = Session & { userId: string }

export const authorize = (config: AuthConfig, user: Session | null): AuthUser | null => {
  if (!user || !isAllowedEmail(config, user.email)) return null
  return { ...user, userId: user.account ?? user.sub }
}

export const withAccount = async (identity: Identity & { account?: string | null }): Promise<Session> => {
  if (identity.account) return { ...identity, account: identity.account }
  try {
    return { ...identity, account: await resolveAccount(db(), GOOGLE, identity.sub) }
  } catch (error) {
    console.error("account:", error)
    return { ...identity, account: null }
  }
}

const signedIn = async (config: AuthConfig, session: Session | null) =>
  session && isAllowedEmail(config, session.email) ? authorize(config, await withAccount(session)) : null

/**
 * The user, or the refusal to return in their place.
 *
 * ```ts
 * const auth = await requireUser(request)
 * if (auth instanceof Response) return auth
 * ```
 */
export const requireUser = async (request: Request): Promise<AuthUser | Response> => {
  const foreign = refuseForeignOrigin(request)
  if (foreign) return foreign

  const store = await cookies()

  const host = request.headers.get("host")
  if (
    process.env.NODE_ENV === "development" &&
    isLanSignInRequest(process.env, host) &&
    !store.has(LAN_SIGNED_OUT_COOKIE_NAME)
  ) {
    const { readLanAccount } = await import("./lan-account")
    const lan = await signedIn(readAuthConfig(), await readLanAccount())
    if (lan) {
      if (!isLanWriteAllowed(request.method, request.headers.get("origin"), host)) {
        return Response.json({ error: "foreign origin" }, { status: 403 })
      }
      return lan
    }
  }

  const secret = process.env.AUTH_SECRET ?? ""
  const token = store.get(SESSION_COOKIE_NAME)?.value

  const auth = await signedIn(readAuthConfig(), verifySession(secret, token, Date.now()))
  if (!auth) {
    if (token !== undefined) store.delete(SESSION_COOKIE_NAME)
    return Response.json({ error: "unauthenticated" }, { status: 401 })
  }

  store.set(SESSION_COOKIE_NAME, signSession(secret, auth, sessionExpiryFrom(Date.now())), sessionCookieOptions())
  return auth
}

export const PRIVATE = { "cache-control": "private, no-store" }

export const failure = (error: string, status: number) => Response.json({ error }, { status })

const pausedUntilFor = async (error: unknown): Promise<string | null> => {
  if (!isPausedError(error)) return null
  return (await devPausedUntil()) ?? pausedUntil(Date.now())
}

export const unavailable = async (label: string, error: unknown) => {
  console.error(`${label}:`, error)
  const until = await pausedUntilFor(error)
  return until ? Response.json({ error: PAUSED, until }, { status: 503 }) : failure("storage unavailable", 503)
}

export const storageFailure = async (label: string, error: unknown) => {
  console.error(`${label}:`, error)
  const until = await pausedUntilFor(error)
  return until ? { failure: "paused" as const, until } : { failure: "storage" as const }
}
