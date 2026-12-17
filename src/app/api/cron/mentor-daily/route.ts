import { cronAuthorized, dispatchRequest } from "@/lib/mentor-alarm"
import { PRIVATE, failure } from "@/lib/require-user"

export const runtime = "nodejs"
export const maxDuration = 60

export const GET = async (request: Request) => {
  const { CRON_SECRET, GITHUB_DISPATCH_TOKEN, VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG } = process.env
  if (!CRON_SECRET || !GITHUB_DISPATCH_TOKEN) return Response.json({ skipped: "not set up" }, { headers: PRIVATE })
  if (!cronAuthorized(request.headers.get("authorization"), CRON_SECRET)) {
    return failure("unauthorized", 401)
  }
  if (!VERCEL_GIT_REPO_OWNER || !VERCEL_GIT_REPO_SLUG) {
    console.error("mentor alarm: this deployment names no GitHub repository")
    return failure("not configured", 500)
  }

  const { url, init } = dispatchRequest(GITHUB_DISPATCH_TOKEN, VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG)
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
    if (response.status !== 200) {
      const detail = (await response.text().catch(() => "")).slice(0, 300)
      console.error(`mentor alarm: GitHub answered ${response.status}: ${detail}`)
      return failure("dispatch failed", 502)
    }
    const run = (await response.json().catch(() => null)) as { workflow_run_id?: number } | null
    return Response.json({ runId: run?.workflow_run_id ?? null }, { headers: PRIVATE })
  } catch (error) {
    console.error("mentor alarm: dispatch request failed", error)
    return failure("dispatch failed", 502)
  }
}
