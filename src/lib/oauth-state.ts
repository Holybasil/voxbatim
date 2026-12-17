import { cookies } from "next/headers"
import "server-only"

import { safeReturnPath } from "./return-path"
import {
  SIGN_IN_RETURN_COOKIE,
  type SignInFailure,
  encodeSignInReturn,
  signInReturnCookieOptions,
} from "./sign-in-failure"
import { signToken, verifyToken } from "./signed-token"

export const OAUTH_COOKIE_NAME = "voxbatim_oauth"
export const OAUTH_COOKIE_PATH = "/api/auth/google"
export const OAUTH_MAX_AGE_SECONDS = 10 * 60
const RETURN_STATE_READABLE_MS = 30 * 24 * 60 * 60 * 1000

export type OAuthState = {
  state: string
  nonce: string
  verifier: string
  from: string
}

export const signOAuthState = (secret: string, value: OAuthState, nowMs: number) =>
  signToken(secret, { typ: "oauth", ...value, exp: nowMs + OAUTH_MAX_AGE_SECONDS * 1000 })

export const verifyOAuthState = (secret: string, token: unknown, nowMs: number): OAuthState | null => {
  const claims = verifyToken(secret, token, nowMs, "oauth")
  if (!claims) return null
  const { state, nonce, verifier, from } = claims
  if (typeof state !== "string" || !state) return null
  if (typeof nonce !== "string" || !nonce) return null
  if (typeof verifier !== "string" || !verifier) return null
  if (typeof from !== "string") return null
  return { state, nonce, verifier, from: safeReturnPath(from) }
}

type ReturnState = { from: string; expired: boolean }

export const signReturnState = (secret: string, random: string, from: string, nowMs: number) =>
  signToken(secret, { typ: "oauth-return", r: random, from, iat: nowMs, exp: nowMs + RETURN_STATE_READABLE_MS })

export const readReturnState = (secret: string, token: unknown, nowMs: number): ReturnState | null => {
  const claims = verifyToken(secret, token, nowMs, "oauth-return")
  if (!claims || typeof claims.from !== "string" || typeof claims.iat !== "number") return null
  return { from: safeReturnPath(claims.from), expired: nowMs >= claims.iat + OAUTH_MAX_AGE_SECONDS * 1000 }
}

export const callbackFailureOf = (params: URLSearchParams): SignInFailure | null => {
  const error = params.get("error")
  if (error === null) return null
  return error === "access_denied" ? "cancelled" : "failed"
}

export const oauthCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV !== "development",
  sameSite: "lax" as const,
  path: OAUTH_COOKIE_PATH,
  maxAge: OAUTH_MAX_AGE_SECONDS,
})

export const rememberSignInFailure = async (reason: SignInFailure, from: string) => {
  const store = await cookies()
  store.set(SIGN_IN_RETURN_COOKIE, encodeSignInReturn(reason, from), signInReturnCookieOptions())
}
