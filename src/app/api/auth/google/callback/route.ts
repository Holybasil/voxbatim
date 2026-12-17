import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import type { NextRequest } from "next/server"
import * as client from "openid-client"

import { googleCallbackUrl, identityFromClaims, isAllowedEmail, readAuthConfig } from "@/lib/auth-config"
import { googleConfiguration } from "@/lib/google-oidc"
import {
  OAUTH_COOKIE_NAME,
  OAUTH_COOKIE_PATH,
  callbackFailureOf,
  readReturnState,
  rememberSignInFailure,
  verifyOAuthState,
} from "@/lib/oauth-state"
import { withAccount } from "@/lib/require-user"
import { SESSION_COOKIE_NAME, sessionCookieOptions, sessionExpiryFrom, signSession, verifySession } from "@/lib/session"
import type { SignInFailure } from "@/lib/sign-in-failure"

export const runtime = "nodejs"

const landing = async (path: string): Promise<never> => {
  const store = await cookies()
  store.set(OAUTH_COOKIE_NAME, "", { path: OAUTH_COOKIE_PATH, maxAge: 0 })
  redirect(path)
}

const fail = async (reason: SignInFailure, from: string) => {
  await rememberSignInFailure(reason, from)
  return landing(from)
}

export const GET = async (request: NextRequest) => {
  const config = readAuthConfig()
  const secret = process.env.AUTH_SECRET ?? ""
  const params = request.nextUrl.searchParams
  const now = Date.now()
  const stored = verifyOAuthState(secret, request.cookies.get(OAUTH_COOKIE_NAME)?.value, now)
  const returned = readReturnState(secret, params.get("state"), now)
  const from = returned?.from ?? stored?.from ?? "/"

  if (!config.clientId || !config.clientSecret || !secret) return fail("failed", from)

  const failure = callbackFailureOf(params)
  if (failure) return fail(failure, from)
  if (!stored) {
    if (verifySession(secret, request.cookies.get(SESSION_COOKIE_NAME)?.value, now)) return landing(from)
    return fail(returned?.expired ? "expired" : "failed", from)
  }

  let claims: Record<string, unknown> | undefined
  try {
    const oidc = await googleConfiguration(config)
    const tokens = await client.authorizationCodeGrant(
      oidc,
      new URL(`${googleCallbackUrl(undefined, request.nextUrl.origin)}?${params}`),
      {
        pkceCodeVerifier: stored.verifier,
        expectedState: stored.state,
        expectedNonce: stored.nonce,
      },
    )
    claims = tokens.claims()
  } catch {}
  if (!claims) return fail("failed", from)

  const identity = identityFromClaims(claims)
  if (!identity || !isAllowedEmail(config, identity.email)) return fail("not-allowed", from)

  const session = await withAccount(identity)

  if (process.env.NODE_ENV === "development") {
    const { writeLanAccount } = await import("@/lib/lan-account")
    await writeLanAccount(session).catch(() => {})
  }

  const store = await cookies()
  store.set(SESSION_COOKIE_NAME, signSession(secret, session, sessionExpiryFrom(Date.now())), sessionCookieOptions())
  return landing(from)
}
