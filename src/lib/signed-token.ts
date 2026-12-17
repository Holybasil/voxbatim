import { createHmac, timingSafeEqual } from "node:crypto"
import "server-only"

export type TokenType = "session" | "oauth" | "oauth-return"

export type Claims = Record<string, unknown> & { typ: TokenType; exp: number }

const DIGEST_BYTES = 32

const hmac = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest()

export const signToken = (secret: string, claims: Claims): string => {
  if (!secret) throw new Error("AUTH_SECRET is not set — refusing to sign a token")
  if (!Number.isSafeInteger(claims.exp) || claims.exp <= 0) {
    throw new Error("token expiry must be a positive integer number of milliseconds")
  }
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url")
  return `${payload}.${hmac(secret, payload).toString("base64url")}`
}

export const verifyToken = (secret: string, token: unknown, nowMs: number, typ: TokenType): Claims | null => {
  if (!secret || typeof token !== "string") return null

  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [payload, signature] = parts
  if (!/^[A-Za-z0-9_-]+$/.test(payload)) return null

  const provided = Buffer.from(signature, "base64url")
  if (provided.length !== DIGEST_BYTES) return null
  if (!timingSafeEqual(provided, hmac(secret, payload))) return null

  let claims: unknown
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
  } catch {
    return null
  }
  if (typeof claims !== "object" || claims === null || Array.isArray(claims)) return null

  const record = claims as Record<string, unknown>
  if (record.typ !== typ) return null
  if (typeof record.exp !== "number" || !Number.isSafeInteger(record.exp)) return null
  if (nowMs >= record.exp) return null
  return record as Claims
}
