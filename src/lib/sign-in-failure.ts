import { safeReturnPath } from "./return-path"

export const SIGN_IN_RETURN_COOKIE = "voxbatim_sign_in_failed"

const REASONS = ["not-allowed", "cancelled", "failed", "expired", "lan-no-account", "not-set-up"] as const

export type SignInFailure = (typeof REASONS)[number]

export type SignInReturn = { reason: SignInFailure; from: string }

export const SIGN_IN_FAILURE_MESSAGES: Record<Exclude<SignInFailure, "cancelled">, string> = {
  "not-allowed": "That Google account can’t sign in here.",
  failed: "Couldn’t sign in. Try again.",
  expired: "Sign-in timed out. Try again.",
  "not-set-up": "Google sign-in isn’t set up yet. The README says how.",
  "lan-no-account": "Sign in at localhost:3001 on the Mac first.",
}

const isReason = (value: string | null): value is SignInFailure => REASONS.some(reason => reason === value)

export const encodeSignInReturn = (reason: SignInFailure, from: string) =>
  new URLSearchParams({ reason, from }).toString()

export const parseSignInReturn = (value: string | null | undefined): SignInReturn | null => {
  const params = new URLSearchParams(value ?? "")
  const reason = params.get("reason")
  return isReason(reason) ? { reason, from: safeReturnPath(params.get("from")) } : null
}

export const signInReturnCookieOptions = () => ({
  secure: process.env.NODE_ENV !== "development",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60,
})
