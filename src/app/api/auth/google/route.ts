import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { type NextRequest, NextResponse } from "next/server"
import * as client from "openid-client"

import { googleCallbackUrl, isAllowedEmail, readAuthConfig } from "@/lib/auth-config"
import { googleConfiguration } from "@/lib/google-oidc"
import { LAN_SIGNED_OUT_COOKIE_NAME, isLanSignInRequest } from "@/lib/lan-sign-in"
import {
  OAUTH_COOKIE_NAME,
  oauthCookieOptions,
  rememberSignInFailure,
  signOAuthState,
  signReturnState,
} from "@/lib/oauth-state"
import { safeReturnPath } from "@/lib/return-path"
import type { SignInFailure } from "@/lib/sign-in-failure"

export const runtime = "nodejs"

const fail = async (reason: SignInFailure, from: string): Promise<never> => {
  await rememberSignInFailure(reason, from)
  redirect(from)
}

export const GET = async (request: NextRequest) => {
  const config = readAuthConfig()
  const from = safeReturnPath(request.nextUrl.searchParams.get("from"))

  if (process.env.NODE_ENV === "development" && isLanSignInRequest(process.env, request.headers.get("host"))) {
    const store = await cookies()
    store.set(LAN_SIGNED_OUT_COOKIE_NAME, "", { path: "/", maxAge: 0 })
    const { readLanAccount } = await import("@/lib/lan-account")
    const account = await readLanAccount()
    if (!account || !isAllowedEmail(config, account.email)) return fail("lan-no-account", from)
    redirect(from)
  }

  const secret = process.env.AUTH_SECRET ?? ""
  if (!config.clientId || !config.clientSecret || !secret) {
    console.error("Google sign-in is not configured")
    return fail("not-set-up", from)
  }

  const oidc = (await googleConfiguration(config).catch(() => null)) ?? (await fail("failed", from))

  const now = Date.now()
  const verifier = client.randomPKCECodeVerifier()
  const state = signReturnState(secret, client.randomState(), from, now)
  const nonce = client.randomNonce()
  const authorizationUrl = client.buildAuthorizationUrl(oidc, {
    redirect_uri: googleCallbackUrl(undefined, request.nextUrl.origin),
    scope: "openid email profile",
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce,
    prompt: "select_account",
  })

  const response = NextResponse.redirect(authorizationUrl)
  response.cookies.set(
    OAUTH_COOKIE_NAME,
    signOAuthState(secret, { state, nonce, verifier, from }, now),
    oauthCookieOptions(),
  )
  return response
}
