/**
 * Where a Google sign-in is allowed to send you afterwards, whether it worked or not.
 *
 * Sign-in is usually started while you are reading an episode, so landing on the home page
 * afterwards loses the episode, the playback position and the very line you went to sign in for.
 * `?from=` carries it back through Google and out of the callback.
 *
 * **That parameter is attacker-controllable, which makes this an open-redirect check rather than a
 * convenience.** A link to `/api/auth/google?from=https://not-this-site/` would otherwise bounce someone
 * straight off the site immediately after they signed in — the one moment they are least
 * likely to look at the address bar.
 *
 * Resolved against a placeholder origin rather than pattern-matched. A denylist here has to
 * anticipate `//host`, `https://host`, `javascript:`, a backslash that some parsers fold to a slash,
 * and control characters the browser strips before parsing; resolving asks the one question that
 * actually matters — did it stay on this origin — and every one of those answers it in the same way.
 *
 * The hash and any credentials are dropped: only the path and query come back.
 */
const PLACEHOLDER_ORIGIN = "http://return-path.invalid"

export const safeReturnPath = (raw: string | null | undefined): string => {
  if (!raw) return "/"

  try {
    const url = new URL(raw, PLACEHOLDER_ORIGIN)
    if (url.origin !== PLACEHOLDER_ORIGIN || url.pathname.startsWith("//")) return "/"
    return `${url.pathname}${url.search}`
  } catch {
    // `new URL` throws on inputs no amount of resolving makes sense of. Home is always safe.
    return "/"
  }
}
