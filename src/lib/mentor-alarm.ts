import { timingSafeEqual } from "node:crypto"

export const cronAuthorized = (header: string | null, secret: string | undefined) => {
  if (!secret || header === null) return false
  const provided = Buffer.from(header)
  const expected = Buffer.from(`Bearer ${secret}`)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export const dispatchRequest = (token: string, owner: string, repo: string) => ({
  url: `https://api.github.com/repos/${owner}/${repo}/actions/workflows/mentor-daily.yml/dispatches`,
  init: {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2026-03-10",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref: "main", inputs: { mode: "--apply", source: "alarm" } }),
  } satisfies RequestInit,
})
