export const SITE_NAME = "Voxbatim"
export const MIN_PRERENDERED_ROWS = 5
export const LIST_PAGE_FETCH_PRELOADS = new Set(["/api/progress", "/api/completions"])

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

export const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(point) ? String.fromCodePoint(point) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })

export const titleOf = (html: string) => {
  const match = html.match(/<title>([^<]*)<\/title>/)
  return match ? decodeEntities(match[1]) : null
}

export const pageTitleProblem = (html: string) => {
  const title = titleOf(html)
  if (title === null) return "has no <title>"
  if (title === SITE_NAME || title.endsWith(` · ${SITE_NAME}`)) return null
  return `title "${title}" does not end with " · ${SITE_NAME}"`
}

const headingTexts = (html: string) =>
  [...html.matchAll(/<h1[^>]*>([^<]*)/g)].map(match => decodeEntities(match[1]).trim())

export const episodePageProblems = (html: string, name: string) => {
  const problems: string[] = []
  const title = titleOf(html)
  if (title !== `${name} · ${SITE_NAME}`) problems.push(`title is "${title}", not "${name} · ${SITE_NAME}"`)
  if (!headingTexts(html).includes(name)) problems.push("has no <h1> carrying the episode's name")
  const rows = html.match(/data-index="\d+"/g)?.length ?? 0
  if (rows < MIN_PRERENDERED_ROWS) problems.push(`prerenders ${rows} caption rows, fewer than ${MIN_PRERENDERED_ROWS}`)
  return problems
}

export const listPayloadProblems = (text: string) => {
  const problems: string[] = []
  for (const match of text.matchAll(/:HL\["([^"]+)","fetch"/g))
    problems.push(`carries a fetch preload hint for ${match[1]}`)
  for (const match of text.matchAll(/<link\b[^>]*>/g)) {
    const tag = match[0]
    if (!/\brel="preload"/.test(tag) || !/\bas="fetch"/.test(tag)) continue
    const href = tag.match(/\bhref="([^"]+)"/)?.[1]
    if (href && !LIST_PAGE_FETCH_PRELOADS.has(href)) problems.push(`preloads ${href}`)
  }
  if (text.includes("index.words.json")) problems.push("mentions index.words.json")
  return problems
}

export const CRASH_SWITCH_MARK = "Crash switch"

export const carriesCrashSwitch = (text: string) => text.includes(CRASH_SWITCH_MARK)
