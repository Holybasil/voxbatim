import { addDayKey } from "./mentor-candidates.ts"

export interface Night {
  day: string
  folder: string
  offered: boolean
  selected: { url: string; title?: string; show?: string } | null
  slug: string | null
  held: string | null
  parked: string | null
  commit: string | null
  summary: { status?: string; stoppedAt?: { step: string }[]; waitingOn?: string[] } | null
}

const monthDay = (day: string) => day.slice(5)
const open = (n: Night) => `session “new-episode ${n.folder.split("/").at(-1)}” is still open`

function stage(n: Night, live: boolean) {
  if (n.parked) return `stopped on branch ${n.parked}`
  if (n.held) return `committed and held on branch ${n.held}`
  if (n.commit) return `committed on local main (${n.commit.slice(0, 7)}), not pushed`
  const step = n.summary?.stoppedAt?.[0]?.step
  const where = live ? open(n) : "its session has ended and left the files on main"
  if (!n.summary) return `${live ? "still being added" : "the run did not finish"}, ${where}`
  if (step) return `not committed, stopped at ${step}, ${where}`
  if (live && n.summary.waitingOn?.length) return `not committed, waiting for your answer, ${where}`
  return `not committed, ${where}`
}

const unfinished = (n: Night, live: boolean) =>
  `${monthDay(n.day)}'s “${n.selected?.title || n.slug || n.selected?.url}” is not live, ${stage(n, live)}${live && (n.parked || n.held || n.commit) ? `, ${open(n)}` : ""}`

export function priorNight({
  today,
  live,
  nights,
  onMain,
  branches,
}: {
  today: string
  live: { name: string; folder: string | null }[]
  nights: Night[]
  onMain: Set<string>
  branches: string[]
}) {
  const close: string[] = []
  const blocks: Night[] = []
  const blocked: string[] = []
  const notes: string[] = []
  const judged = new Set<string>()

  for (const session of live) {
    const n = nights.find(n => n.folder === session.folder)
    if (!n) {
      close.push(session.name)
      continue
    }
    judged.add(n.folder)
    if (!n.selected && n.offered) close.push(session.name)
    else if (!n.selected)
      blocked.push(`the ${monthDay(n.day)} session has offered no candidates and has no pick yet, ${open(n)}`)
    else if (!n.slug || !onMain.has(n.slug)) {
      blocks.push(n)
      blocked.push(unfinished(n, true))
    }
  }

  for (const n of nights.filter(n => n.day === addDayKey(today, -1) && !judged.has(n.folder) && n.selected)) {
    if (!n.slug)
      notes.push(
        `the episode picked on ${monthDay(n.day)} (${n.selected!.title || n.selected!.url}) failed to download and was not added`,
      )
    else if (!onMain.has(n.slug)) {
      blocks.push(n)
      blocked.push(unfinished(n, false))
    }
  }

  const ownBranches = new Set(blocks.flatMap(n => [n.held, n.parked]).filter(Boolean))
  const stray = branches.filter(b => !ownBranches.has(b) && !onMain.has(b.slice(b.indexOf("/") + 1)))
  if (stray.length) notes.push(`branches still not live: ${stray.join(", ")}`)

  if (blocked.length)
    return {
      action: "block" as const,
      close,
      notice: [`No candidates tonight: ${blocked.join("; ")}`, ...notes].join("; "),
    }
  return { action: close.length ? ("close" as const) : ("go" as const), close, notice: notes.join("; ") || null }
}
