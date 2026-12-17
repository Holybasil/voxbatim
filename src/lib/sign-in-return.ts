import { SIGN_IN_RETURN_COOKIE, type SignInReturn, parseSignInReturn } from "./sign-in-failure"

let taken: SignInReturn | null | undefined

const decoded = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

export const takeSignInReturn = (): SignInReturn | null => {
  if (taken !== undefined) return taken
  const prefix = `${SIGN_IN_RETURN_COOKIE}=`
  const raw = document.cookie.split("; ").find(part => part.startsWith(prefix))
  if (raw) document.cookie = `${SIGN_IN_RETURN_COOKIE}=; Max-Age=0; path=/`
  taken = raw ? parseSignInReturn(decoded(raw.slice(prefix.length))) : null
  return taken
}
