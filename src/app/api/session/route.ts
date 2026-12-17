import { cookies } from "next/headers"

import { LAN_SIGNED_OUT_COOKIE_NAME, isLanSignInRequest } from "@/lib/lan-sign-in"
import { refuseForeignOrigin, requireUser } from "@/lib/require-user"
import { SESSION_COOKIE_NAME, lanSignedOutCookieOptions } from "@/lib/session"

export const runtime = "nodejs"

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  return Response.json({
    sub: auth.userId,
    email: auth.email,
    name: auth.name,
    picture: auth.picture,
  })
}

export const DELETE = async (request: Request) => {
  const foreign = refuseForeignOrigin(request)
  if (foreign) return foreign

  const store = await cookies()
  store.delete(SESSION_COOKIE_NAME)
  if (isLanSignInRequest(process.env, request.headers.get("host"))) {
    store.set(LAN_SIGNED_OUT_COOKIE_NAME, "1", lanSignedOutCookieOptions())
  }
  return Response.json({ ok: true })
}
