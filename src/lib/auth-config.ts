import "server-only"

import { DEVELOPMENT_ORIGIN, PRODUCTION_ORIGIN } from "./site-origin"

export { DEVELOPMENT_ORIGIN, PRODUCTION_ORIGIN }
export const LOCAL_PRODUCTION_ORIGIN = "http://localhost:3000"
export const GOOGLE_ISSUER = "https://accounts.google.com"
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback"

export type AuthConfig = {
  clientId: string
  clientSecret: string
  allowedEmails: string[]
}

export type Identity = {
  sub: string
  email: string
  name: string
  picture: string
}

export type Session = Identity & { account: string | null }

const parseList = (raw: string | undefined) =>
  (raw ?? "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean)

export const readAuthConfig = (env: Record<string, string | undefined> = process.env): AuthConfig => ({
  clientId: env.GOOGLE_CLIENT_ID?.trim() ?? "",
  clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
  allowedEmails: parseList(env.AUTH_ALLOWED_EMAILS).map(email => email.toLowerCase()),
})

export const isAllowedEmail = (config: Pick<AuthConfig, "allowedEmails">, email: string) =>
  email.trim() !== "" && config.allowedEmails.includes(email.trim().toLowerCase())

export const authOrigin = (
  nodeEnv: string | undefined = process.env.NODE_ENV,
  requestOrigin?: string,
  onVercel = Boolean(process.env.VERCEL_REGION),
) => {
  if (nodeEnv === "development") return DEVELOPMENT_ORIGIN
  if (!onVercel && requestOrigin === LOCAL_PRODUCTION_ORIGIN) return LOCAL_PRODUCTION_ORIGIN
  return PRODUCTION_ORIGIN
}

export const googleCallbackUrl = (nodeEnv?: string, requestOrigin?: string, onVercel?: boolean) =>
  `${authOrigin(nodeEnv, requestOrigin, onVercel)}${GOOGLE_CALLBACK_PATH}`

const text = (value: unknown) => (typeof value === "string" ? value : "")

export const identityFromClaims = (claims: Record<string, unknown> | undefined): Identity | null => {
  if (!claims) return null
  const sub = text(claims.sub)
  const email = text(claims.email)
  if (!sub || !email || claims.email_verified !== true) return null
  return { sub, email, name: text(claims.name), picture: text(claims.picture) }
}
