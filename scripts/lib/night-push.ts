import { nextEpisodeId } from "./episode-ids.ts"

export const holdBranch = slug => `hold/${slug}`

export const parkedBranch = slug => `parked/${slug}`

const episodeOnly = (slug, c) =>
  c.files.length > 0 && c.files.every(f => f.startsWith(`public/podcast-folder/${slug}/`))

const NO_ACCESS =
  /denied to |returned error: 403|could not read Username|Authentication failed|repository (\S+ )?not found/i

export const noPushAccess = stderr => NO_ACCESS.test(stderr)

export function pushRefusals({ slug, branch, commit, ahead, behind, held = null as string | null }) {
  const reasons: string[] = []
  if (held)
    reasons.push(`this episode is held on ${held}; fix it there, then put it back on main with hold-night.ts --release`)
  if (branch !== "main") reasons.push(`on branch ${branch}, not main`)
  if (!commit) {
    reasons.push("this episode has no commit yet")
    return reasons
  }
  if (behind) reasons.push(`GitHub has ${behind} commits this checkout lacks; pull them first`)
  if (!ahead.length) {
    reasons.push("nothing here is ahead of GitHub; this episode may already be pushed")
    return reasons
  }
  if (!ahead.some(c => c.hash === commit))
    reasons.push(`this episode's commit ${commit.slice(0, 7)} is not among the commits to push`)
  return reasons
}

export const LIST_INDEX = "public/podcast-folder/index.json"

export const releaseStrays = (slug, files) =>
  files.filter(
    f => !f.startsWith(`public/podcast-folder/${slug}/`) && f !== LIST_INDEX && !f.startsWith("public/channel-art/"),
  )

export function releasedList(mainList, heldList, slug, usedMax = 0) {
  if (mainList.some(e => e.slug === slug)) return { problem: `index.json on main already has ${slug}` } as const
  const entry = heldList.find(e => e.slug === slug)
  if (!entry) return { problem: `index.json on the other branch has no ${slug}` } as const
  return { list: [...mainList, { ...entry, id: nextEpisodeId(mainList, usedMax) }] }
}

export function parkedListChange(headList, workList, slug) {
  if (headList.some(e => e.slug === slug)) return { problem: `${slug} is already committed in index.json on main` }
  const own = workList.filter(e => e.slug === slug)
  if (own.length > 1) return { problem: `${slug} appears ${own.length} times in index.json` }
  const rest = workList.filter(e => e.slug !== slug)
  if (JSON.stringify(rest) !== JSON.stringify(headList))
    return { problem: "index.json carries changes other than this episode" }
  return { entry: own[0] ?? null }
}

export function parkRefusals({ slug, branch, committed, held, parkedExists, files }) {
  const reasons: string[] = []
  if (branch !== "main") reasons.push(`on branch ${branch}, not main`)
  if (committed) reasons.push("this episode is already committed; move it with hold-night.ts, without --park")
  if (held) reasons.push(`this episode is already held on ${held}`)
  if (parkedExists) reasons.push(`branch ${parkedBranch(slug)} already exists`)
  if (!files.length) reasons.push("main has no uncommitted files of this episode")
  return reasons
}

export function holdRefusals({ slug, branch, commit, ahead, holdExists }) {
  const reasons: string[] = []
  if (branch !== "main") reasons.push(`on branch ${branch}, not main`)
  if (!commit) return [...reasons, "this episode has no commit yet"]
  if (holdExists) reasons.push(`branch ${holdBranch(slug)} already exists`)
  const at = ahead.findIndex(c => c.hash === commit)
  if (at === -1)
    return [
      ...reasons,
      `this episode's commit ${commit.slice(0, 7)} is already pushed and cannot be held; fix it and push again`,
    ]
  const above = ahead.slice(0, at).filter(c => !episodeOnly(slug, c))
  if (above.length)
    reasons.push(
      `other commits sit on top of this episode's and would move with it: ${above.map(c => `${c.short} ${c.subject}`).join("; ")}`,
    )
  return reasons
}

interface StepRun {
  code: number
  out: string
}

const reasonsOf = (out: string) => {
  const lines = out.split("\n").map(l => l.trim())
  const listed = lines.filter(l => l.startsWith("- ")).map(l => l.slice(2))
  if (listed.length) return listed.join("; ")
  const failed = lines.filter(l => l.startsWith("✗ ")).map(l => l.slice(2))
  return failed.length ? failed.join("; ") : (lines.filter(Boolean).at(-1) ?? "no output")
}

export function publishOutcome({
  slug,
  held,
  push,
  hold,
  live,
}: {
  slug: string
  held: string | null
  push: StepRun
  hold: StepRun | null
  live: StepRun | null
}) {
  if (push.code === 3) {
    const why = push.out.match(/stays on main: (.+)$/m)?.[1] ?? reasonsOf(push.out)
    return { code: 3, line: `Live: no, nothing to push to (${why}); the episode stays on main, and nothing is wrong` }
  }
  if (push.code !== 0) {
    const notPushed = `Live: no, not pushed (${reasonsOf(push.out)})`
    if (held) return { code: 2, line: `${notPushed}; the episode is already on ${held}` }
    if (hold?.code === 0)
      return { code: 2, line: `${notPushed}; held on ${holdBranch(slug)}, so main no longer has it` }
    return {
      code: 2,
      line: `${notPushed}; not held either (${hold ? reasonsOf(hold.out) : "hold-night.ts did not run"}), the commit is still on local main`,
    }
  }
  const served = live?.code === 0 ? live.out.match(/^live: \S+ \(the site serves (\w+)\)$/m) : null
  if (served) return { code: 0, line: `Live: yes, the site serves ${served[1]}` }
  if (live?.code === 0 && /^no NEXT_PUBLIC_SITE_ORIGIN set/m.test(live.out))
    return {
      code: 4,
      line: "Live: not checked, pushed to origin/main; no NEXT_PUBLIC_SITE_ORIGIN is set, so nothing looked at the site",
    }
  const why = live ? `wait-live.ts exited ${live.code} (${reasonsOf(live.out)})` : "wait-live.ts did not run"
  return { code: 4, line: `Live: not confirmed, pushed to origin/main; ${why}` }
}
