import { formatTokens } from "./claude-cli.ts"
import { APPLE_REPORT_SECONDS } from "./retime-captions.ts"
import { timestampToSeconds } from "./vtt-to-sentences.ts"

export const CLAUDE_SLOTS = {
  status: "<!-- Claude: status, one sentence on how far it got and what stopped it -->",
  reading: "<!-- Claude: reading, what the translation, fragment and seam lines showed and what you did about it -->",
  live: "<!-- Claude: live, what publish-night.ts printed after “Live:” on its last line, and whether a reminder is set -->",
}

const APPLE_VERDICT = { agrees: "Apple agrees", disagrees: "Apple disagrees", none: "no Apple transcript" }

const SOURCES = [
  ["youtube", "YouTube"],
  ["apple", "Apple"],
]

export function heardCell(source) {
  if (!source || source.support === "none") return "not covered"
  if (source.support === "silent") return "same as the caption"
  return source.heard.join(" ")
}

const applied = line => line.items.filter(i => i.verdict !== "drop")
const changeCell = line =>
  applied(line)
    .map(i => `${i.span} → ${i.replacement}`)
    .join("; ")
const agreedCell = line =>
  applied(line)
    .map(i =>
      SOURCES.filter(([key]) => i.sources?.[key]?.support === "agree")
        .map(([, label]) => label)
        .join(", "),
    )
    .join("; ")
const perItem = (line, f) => applied(line).map(f).join("; ")

export const clock = (seconds: number) => {
  const m = Math.floor(seconds / 60)
  const s = (seconds - m * 60).toFixed(1).padStart(4, "0")
  return `${m}:${s}`
}

const shortClock = timestamp => timestamp.replace(/^00:/, "").replace(/\.\d+$/, "")

export interface DroppedFill {
  problem?: string | null
  applied?: number
  wordTimesDropped?: number
  found: { line: number; after?: number; start: string; heard: string; spare: number; voiced: number }[]
}

function droppedSection(dropped: DroppedFill | null) {
  if (!dropped) return ["Not checked."]
  if (dropped.problem) return [`Nothing added: ${dropped.problem}`]
  if (!dropped.found.length) return ["None."]
  return [
    `These places have sound but no caption, and Apple heard these words there. retext.ts added them after the word before, or at the start of the next line where Apple ends a sentence first (${dropped.applied} lines).`,
    "",
    "| Line | Time | Words added | Spare time / voiced |",
    "|---|---|---|---|",
    ...dropped.found.map(
      d => `| ${d.line} | ${shortClock(d.start)} | ${d.heard} | ${d.spare}s / ${Math.round(d.voiced * 100)}% |`,
    ),
  ]
}

export function renderCaptionsReport({ episode, retext, date, fill, dropped = null as DroppedFill | null }) {
  const inserted = new Set((dropped?.found ?? []).map(d => `${d.after ?? d.line} ${d.heard}`))
  const recordOnly = (episode.onlyApple ?? []).filter(o => !inserted.has(`${o.after} ${o.heard}`))
  const { slug, name, stats } = episode
  const auto = episode.lines.filter(l => l.verdict === "auto")
  const ask = episode.lines.filter(l => l.verdict === "ask")
  const manual = episode.lines.filter(l => l.verdict === "manual")
  const out = [
    `# Caption corrections ${date}`,
    "",
    "Status: done",
    "",
    `- slug: ${slug} (${name}), ${stats.lines} lines`,
    `- YouTube: ${episode.youtube?.url ?? `none, ${episode.youtubeProblem ?? "no reason recorded"}`}, covers ${stats.sources?.youtube?.coveredLines ?? 0} lines`,
    `- Apple transcript: ${episode.apple ? `${episode.apple.sentences} sentences` : `none, ${episode.appleProblem ?? "no reason recorded"}`}, covers ${stats.sources?.apple?.coveredLines ?? 0} lines`,
    `- Lines not checked: ${stats.uncheckedLines}`,
    `- Result: auto ${stats.auto} · ask ${stats.ask} · manual ${stats.manual} · dropped ${stats.dropped}. ${retext.applied} applied with retext.ts --batch: orphan ${retext.orphan}, refused ${retext.refused}`,
    "- These corrections are local and are committed with the episode",
    "",
    "This says what was checked, not that every caption is right: YouTube and Apple cover the lines counted above, and only Claude read the rest.",
    "",
    "## Applied: auto (a recognizer agrees with Claude)",
    "",
    "| Line | Time | Before → after | Who agrees |",
    "|---|---|---|---|",
    ...auto.map(l => `| ${l.line} | ${l.time} | ${changeCell(l)} | ${agreedCell(l)} |`),
    "",
    "## Applied on Claude's word alone, without asking (ask)",
    "",
    "| Line | Time | Before → after | YouTube heard | Apple heard | Reason |",
    "|---|---|---|---|---|---|",
    ...ask.map(
      l =>
        `| ${l.line} | ${l.time} | ${changeCell(l)} | ${perItem(l, i => heardCell(i.sources?.youtube))} | ${perItem(l, i => heardCell(i.sources?.apple))} | ${perItem(l, i => i.reason)} |`,
    ),
    "",
    "To undo one:",
    `\`node --env-file=.env.local scripts/retext.ts ${slug} --line <line> --from "<after>" --to "<before>"\``,
    "",
    "## Waiting for you",
    "",
    retext.orphan
      ? `${retext.orphan} would orphan a saved expression and were not applied.`
      : "Nothing. No change orphans a saved expression (a new episode has none yet).",
    "",
    "## Translations and word times",
    "",
    `- Translations dropped by the corrections: ${retext.translationsDropped} lines`,
    `- Word times dropped: ${retext.wordTimesDropped + (dropped?.wordTimesDropped ?? 0)} lines${fill ? ", timed again with words.ts --fill" : ""}`,
    "",
    "## Added: voiced, missing from the captions, heard by Apple",
    "",
    ...droppedSection(dropped),
    "",
    "## Recorded only: YouTube and Apple agree, and the second pass kept the caption",
    "",
    "| Line | Words | YouTube / Apple | Why it was kept |",
    "|---|---|---|---|",
    ...(episode.unreviewed ?? []).map(
      u =>
        `| ${u.line} | ${u.span} | ${u.youtube || "not there"} / ${u.apple || "not there"} | ${u.kept ?? "Claude gave no answer"}${u.proposed ? ` (wanted ${u.proposed}, not sure enough)` : ""} |`,
    ),
    "",
    "## Recorded only: words Apple has and the captions lack",
    "",
    ...(recordOnly.length
      ? recordOnly.map(o => `- After line ${o.after} (Apple ${o.appleTime}): ${o.heard}`)
      : ["None."]),
    "",
    "## Sound without captions",
    "",
    ...(episode.untranscribed == null
      ? [`Not checked: ${episode.untranscribedProblem ?? "no reason recorded"}`]
      : episode.untranscribed.length
        ? episode.untranscribed.map(
            u =>
              `- ${clock(u.start)}–${clock(u.end)}: ${u.verdict}${u.heard ? ` (${u.heard})` : ""}${u.reason ? `, ${u.reason}` : ""}`,
          )
        : ["None."]),
    "",
    "## manual",
    "",
    ...(manual.length
      ? manual.map(l => `- Line ${l.line}: ${l.text} (${l.problem ?? "retext cannot change it"})`)
      : ["None."]),
    "",
    "## Tokens",
    "",
    `- caption check: ${formatTokens(episode.tokens)}`,
    "",
  ]
  return out.join("\n")
}

const appleReopenedLine = ({ appleReopened, applePartial, appleClosed, appleSplit }) => {
  const parts = [
    appleReopened ? `${appleReopened} opened earlier${applePartial ? ` (${applePartial} only partly)` : ""}` : "",
    appleClosed ? `${appleClosed} had their last words spread` : "",
  ].filter(Boolean)
  return `${parts.length ? `: ${parts.join(", ")}` : ""}${appleSplit ? `; ${appleSplit} more had middle words spread` : ""}`
}
const firstWords = (text, n = 12) => {
  const words = text.split(/\s+/).filter(Boolean)
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : words.join(" ")
}

const STOP_REASON = {
  "at-start": () => "it starts within the first 2 seconds, so restarting would repeat the same run",
  short: d =>
    `the decode restarted 2 seconds earlier stopped at ${clock(d.reached)}, shorter than the first one, so it was not used`,
  "not-later": (d, last) =>
    `restarted there, it ran away again from ${clock(d.onset)}, within 30 seconds of the last onset (${clock(last.onset)}), so it was not restarted again`,
  limit: (d, last) =>
    `two restarts did not help (after the second, from ${clock(last.onset)}, it ran away again from ${clock(d.onset)})`,
}

const CUT_PLACE = { head: "the cut opening", ad: "a cut ad" }

function decodeLine(d) {
  const first = d.restarts[0] ?? d
  const opening = `whisper ran away from ${clock(first.onset)} of the original audio (every line gains “${first.prefix}”); `
  if (d.failed)
    return `${opening}${STOP_REASON[d.reason](d, d.restarts.at(-1))}. Not committed: the captions are unusable and the run cannot be resumed. Give this episode up.`
  const again = d.restarts
    .slice(1)
    .map(r => `it ran away again from ${clock(r.onset)} and was restarted again`)
    .join("; ")
  const where = !d.app.line
    ? " No app line comes after the onset."
    : d.app.inCut
      ? ` The onset is in ${CUT_PLACE[d.app.inCut]}; the first app line after it is line ${d.app.line} (${shortClock(d.app.startTime)}) “${firstWords(d.app.text)}”.`
      : ` In the app that is the line at ${shortClock(d.app.startTime)}, “${firstWords(d.app.text)}”.`
  return (
    `${opening}restarted there${again ? `; ${again}` : ""}, and the joined result is clean.${where}` +
    ` Average sentence length per 10 minutes: ${d.lengths.map(n => n ?? "—").join(" / ")} words`
  )
}

const SPONSOR_CATEGORY = { sponsor: "paid sponsor", sponsor_mention: "sponsor roll call", self_promo: "own promotion" }

const sponsorWhere = s =>
  s.beforeLine === null
    ? `from the start to line ${s.afterLine}`
    : s.afterLine === null
      ? `after line ${s.beforeLine} to the end`
      : `between lines ${s.beforeLine} and ${s.afterLine}`

function sponsorLines(sponsors) {
  if (!sponsors) return []
  if (sponsors.problem) return [`- **Sponsor reads**: not looked for, all still in: ${sponsors.problem}`]
  if (!sponsors.segments.length) return ["- **Sponsor reads**: none found"]
  return [
    "- **Sponsor reads**:",
    ...sponsors.segments.map(s => {
      const head = `  - ${s.brand} (${SPONSOR_CATEGORY[s.category]}): `
      if (!s.cut) return `${head}kept, ${s.reason}; ${sponsorWhere(s)}`
      const [from, to] = s.delivered
      const sides = [
        s.beforeText ? `before it “${s.beforeText}”` : "before it the start",
        s.afterText ? `after it “${s.afterText}”` : "after it the end",
      ].join(", ")
      return (
        `${head}cut, ${clock(from)}–${clock(to)} of the original audio (${(to - from).toFixed(1)}s), ` +
        `seam now at ${s.seam === null ? "(unknown)" : clock(s.seam)}; ${sides}`
      )
    }),
  ]
}

const segmentLines = s => (s.lines[0] === s.lines[1] ? `line ${s.lines[0]}` : `lines ${s.lines[0]}–${s.lines[1]}`)
const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function adVerdictLine(v) {
  if (v.verdict === "cut")
    return (
      `cut ${counted(v.segments.length, "segment", "segments")}: ` +
      v.segments
        .map(
          s =>
            `${segmentLines(s)}, ${clock(s.cut[0])}–${clock(s.cut[1])} of the original audio (${(s.cut[1] - s.cut[0]).toFixed(1)}s): “${s.texts.join(" ")}”`,
        )
        .join("; ")
    )
  if (v.verdict === "left") {
    const spansText = spans => spans.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(", ")
    const still = v.segments.filter(s => s.lines !== null)
    const gone = v.segments.filter(s => s.lines === null)
    return [
      ...(still.length
        ? [
            `${counted(still.length, "ad", "ads")} not cut, left in the audio: ` +
              still
                .map(
                  s =>
                    `${segmentLines(s)} (${clock(s.start)}–${clock(s.end)}), ${s.reason}: “${s.texts.join(" ")}”` +
                    (s.laterCut ? ` (${spansText(s.laterCut.spans)} of the original audio in it was cut later)` : ""),
                )
                .join("; "),
          ]
        : []),
      ...(gone.length
        ? [
            `${counted(gone.length, "ad", "ads")} the check left in and a later step cut: ` +
              gone
                .map(
                  s =>
                    `${spansText(s.laterCut.spans)} of the original audio` +
                    (s.laterCut.brands.length ? ` (the sponsor cut, ${s.laterCut.brands.join(", ")})` : "") +
                    `: “${s.texts.join(" ")}”`,
                )
                .join("; "),
          ]
        : []),
    ].join(". ")
  }
  const delta =
    v.declared == null
      ? "the show declares no length"
      : `the delivered audio is ${Math.abs(v.delivered - v.declared).toFixed(0)}s ${v.delivered < v.declared ? "shorter" : "longer"} than the show declares (a mismatch only says this episode's ad load varies)`
  const notAd = v.notAd.length
    ? `, none of them an ad: ${v.notAd.map(n => `line ${n.line} “${n.text}”`).join("; ")}`
    : ""
  const apple = !v.apple
    ? "no Apple transcript, not compared with Apple"
    : !v.apple.ads
      ? "no ad phrases in Apple's copy"
      : v.apple.adjacent === v.apple.ads
        ? `each of the ${v.apple.ads} ads in Apple's copy falls between two lines that are consecutive in ours`
        : `${v.apple.adjacent} of the ${v.apple.ads} ads in Apple's copy fall between two lines that are consecutive in ours; ${[
            ...(v.apple.inOurs ? [`${v.apple.inOurs} are in ours too`] : []),
            ...v.apple.ok.map(
              a =>
                `Apple's ${a.hits.join(", ")} at ${clock(a.start)} is ${a.adjacent === null ? "not located" : "not adjacent"} between our lines ${a.before?.line ?? "the start"} and ${a.after?.line ?? "the end"}, judged absent from ours after reading the lines around it`,
            ),
          ].join("; ")}`
  return (
    `no ads, judged from our own captions: ${delta}; ad phrases in ${counted(v.phrases, "line", "lines")}${notAd}, web addresses in ${counted(v.urls, "line", "lines")}; ` +
    `${v.edges.head}s before the first line, ${v.edges.tail}s after the last; ${apple}.`
  )
}

export function renderNightReport(f) {
  const adsLine = f.adVerdict
    ? adVerdictLine(f.adVerdict)
    : f.adsNotCut?.length
      ? `not cut, still in the audio and the captions (${f.adsNotCut.join("; ")}). ` +
        (f.decode?.failed
          ? "Nothing to cut: the ads were searched for in the runaway transcript, and this episode has to be given up, see Decoding"
          : "Not committed yet; check our copy for ads with `ad-check.ts`, by §3a of the add-episode skill")
      : !f.dai
        ? "no dynamically inserted ads (DAI), so no seams to check."
        : f.seams.length
          ? `cut. These seams do not match the publisher's transcript, so Claude read the captions on both sides: ${f.seams.join("; ")}`
          : "cut, and every seam continues the publisher's transcript."
  const unalignedLine =
    f.dai && !f.adsNotCut?.length && f.unalignedSeams?.length
      ? ` These seams could not be placed on the sound and sit on whisper's segment boundaries: ${f.unalignedSeams.join("; ")}`
      : ""
  const trimLine =
    `${f.trim.head}s at the start, ${f.trim.tail}s at the end, ` +
    (f.trim.trimmed ? "trimmed" : "under 5s in total, not trimmed") +
    (f.trim.heldBack.length ? `. ${f.trim.heldBack.join("; ")}` : "")
  const retimeLine = !f.retime
    ? "did not run (no word times)"
    : `${f.retime.moved} lines moved, median ${f.retime.medianMs}ms, largest ${(f.retime.largestMs / 1000).toFixed(2)}s; ` +
      (f.retime.large.length
        ? `${f.retime.large.length} moved more than 3s and were written all the same (“Apple agrees” means Apple has the line's first words near the new position): ` +
          f.retime.large
            .map(
              m =>
                `line ${m.line} ${m.deltaMs > 0 ? "+" : ""}${(m.deltaMs / 1000).toFixed(2)}s (${clock(timestampToSeconds(m.from))} → ${clock(timestampToSeconds(m.to))}), ${APPLE_VERDICT[m.apple]}`,
            )
            .join("; ")
        : "none moved more than 3s")
  const appleLine = !f.apple
    ? "no Apple transcript, not compared"
    : !f.apple.sameDelivery
      ? `Apple's transcript is of another version of the audio (only ${f.apple.located} of ${f.apple.lines} lines match, ${Math.round((f.apple.located / (f.apple.lines || 1)) * 100)}%, starts a median ${(f.apple.medianMs / 1000).toFixed(2)}s apart), so nothing was compared`
      : `${f.apple.located} of ${f.apple.lines} lines placed in Apple's transcript (lines under three words, and openings repeated nearby, are left out), starts a median ${f.apple.medianMs}ms apart; ` +
        (f.apple.off.length
          ? `${f.apple.off.length} at least ${APPLE_REPORT_SECONDS}s apart where Apple's own times run on evenly and the match is this very line: ` +
            f.apple.off
              .map(
                l =>
                  `line ${l.line} is ${(Math.abs(l.deltaMs) / 1000).toFixed(2)}s ${l.deltaMs > 0 ? "early" : "late"} (${clock(timestampToSeconds(l.startTime))}) “${l.text}”`,
              )
              .join("; ")
          : `none at least ${APPLE_REPORT_SECONDS}s apart (not counting lines where Apple's own times break or the match is another line)`)
  const commit = f.commit ? `${f.commit}` : `not committed: ${f.commitBlockers.join("; ")}`
  return [
    `# Tonight's episode, ${f.date}`,
    "",
    `- Show: ${f.show}${f.core ? " (★ core show)" : ""}`,
    `- Title: ${f.title}${f.released ? ` (released ${f.released})` : ""}`,
    `- Apple link: ${f.url}`,
    `- slug: ${f.slug}`,
    `- Length: ${clock(f.durationSeconds).replace(/\.\d$/, "")} (${f.durationSeconds}s${f.trim.trimmed ? " after trimming edge silence" : ""}), ${f.lines} caption lines`,
    "",
    "## Status",
    "",
    CLAUDE_SLOTS.status,
    "",
    "## Checks",
    "",
    `- **Ads**: ${adsLine}${unalignedLine}`,
    ...sponsorLines(f.sponsors),
    ...(f.decode ? [`- **Decoding**: ${decodeLine(f.decode)}`] : []),
    `- **Edge silence**: ${trimLine}`,
    ...(f.unheardTail?.lines?.length
      ? [
          `- **Extra closing lines**: deleted ${f.unheardTail.lines.length} from line ${f.unheardTail.from} on, heard by neither Apple nor whisper's second pass: ${f.unheardTail.lines.map(t => `“${t}”`).join(" ")}`,
        ]
      : []),
    `- **retime**: ${retimeLine}`,
    `- **Against Apple**: ${appleLine}`,
    `- **Word times**: ${f.words.timed} of ${f.words.total} lines`,
    `  - whisper: ${f.words.timed - (f.words.apple ?? 0)}`,
    `  - Apple: ${f.words.apple ?? 0}${appleReopenedLine(f.words)}${!f.words.apple && f.words.appleProblem ? ` (not used: ${f.words.appleProblem})` : ""}`,
    `  - none (the whole line lights at once): ${f.words.total - f.words.timed}`,
    `- **Tests**: ${f.tests}`,
    `- **What Claude read**: ${CLAUDE_SLOTS.reading}`,
    `- **Caption corrections**: ${f.captions.applied} applied (auto ${f.captions.auto}, ask ${f.captions.ask})${f.captions.dropped ? `; also added words in ${f.captions.dropped} places whisper dropped and Apple heard` : ""}; details in \`${f.captions.report}\``,
    `- **commit**: ${commit}`,
    "",
    "## Live",
    "",
    CLAUDE_SLOTS.live,
    "",
    "## Tokens",
    "",
    ...f.tokens.map(t => `- ${t}`),
    "",
    "## To continue",
    "",
    "Open Claude Code in this repository and say “continue last night's episode” (it reads `routine/latest.md`, follows it to that night's folder and continues from the report.md there).",
    "",
  ].join("\n")
}
