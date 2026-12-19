import { matchesGlob } from "node:path"

export const MAX_FILE_CHARS = 14_000
export const MAX_BULLET_CHARS = 900
export const MAX_SRC_WIDE_CHARS = 8_000
export const EXEMPT_RULE_FILES = [
  "design.md",
  "backend-conventions.md",
  "data-contracts.md",
  "pipeline.md",
  "frontend-conventions.md",
]

type RuleFile = { name: string; text: string }
type SrcEntry = (rel: string) => string | null | undefined

const EXCERPT_CHARS = 60
const SRC_WIDE_PROBES = ["src/x.ts", "src/a/b/c/x.tsx", "src/a/x.css"]

export const charCount = (text: string) => [...text].length

const fmt = (n: number) => n.toLocaleString("en-US")
const basename = (name: string) => name.slice(name.lastIndexOf("/") + 1)
const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2")

export const inScope = (name: string) => name.endsWith(".md") && !EXEMPT_RULE_FILES.includes(basename(name))

export function parseRule(text: string): { paths: string[] | null; bodyStartLine: number } {
  const lines = text.split("\n")
  if (lines[0] !== "---") return { paths: null, bodyStartLine: 1 }
  const end = lines.indexOf("---", 1)
  if (end === -1) return { paths: null, bodyStartLine: 1 }
  const paths: string[] = []
  let inPaths = false
  for (const line of lines.slice(1, end)) {
    const key = line.match(/^(\w+):\s*(.*)$/)
    if (key) {
      inPaths = key[1] === "paths"
      if (inPaths && key[2]) paths.push(unquote(key[2]))
      continue
    }
    const item = line.match(/^\s*-\s+(.+)$/)
    if (inPaths && item) paths.push(unquote(item[1]))
  }
  return { paths, bodyStartLine: end + 2 }
}

function* bodyLines(text: string, bodyStartLine: number) {
  const lines = text.split("\n")
  let fenced = false
  for (let i = bodyStartLine - 1; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) {
      fenced = !fenced
      continue
    }
    if (!fenced) yield { line: lines[i], number: i + 1 }
  }
}

const isSrcWide = (paths: string[] | null) =>
  paths === null || paths.some(glob => SRC_WIDE_PROBES.every(p => matchesGlob(p, glob)))

function namedSrcPath(token: string, srcEntry: SrcEntry) {
  if (/\s/.test(token) || token.startsWith("/") || token.includes("..")) return null
  if (token.startsWith("src/")) {
    const rel = token.slice("src/".length).replace(/\/$/, "")
    return rel ? { named: `src/${rel}`, kind: srcEntry(rel) } : null
  }
  if (!token.includes("/") && !/\.(ts|tsx|css)$/.test(token)) return null
  const rel = token.replace(/\/$/, "")
  const kind = srcEntry(rel)
  return kind ? { named: `src/${rel}`, kind } : null
}

function checkFile({ name, text }: RuleFile, paths: string[] | null, bodyStartLine: number, srcEntry: SrcEntry) {
  const problems: string[] = []
  const total = charCount(text)
  if (total > MAX_FILE_CHARS)
    problems.push(`${name} is ${fmt(total)} chars (${fmt(total - MAX_FILE_CHARS)} over ${fmt(MAX_FILE_CHARS)})`)

  const reported = new Set<string>()
  for (const { line, number } of bodyLines(text, bodyStartLine)) {
    const bullet = line.match(/^\s*- (.*)$/)
    if (bullet) {
      const size = charCount(line.trimStart())
      if (size > MAX_BULLET_CHARS) {
        const chars = [...bullet[1]]
        const excerpt = chars.slice(0, EXCERPT_CHARS).join("") + (chars.length > EXCERPT_CHARS ? "…" : "")
        problems.push(
          `${name}:${number} bullet is ${fmt(size)} chars (${fmt(size - MAX_BULLET_CHARS)} over ${fmt(MAX_BULLET_CHARS)}): "${excerpt}"`,
        )
      }
    }
    if (paths === null) continue
    for (const [, token] of line.matchAll(/`([^`\n]+)`/g)) {
      const found = namedSrcPath(token, srcEntry)
      if (!found || reported.has(found.named)) continue
      const probe = found.kind === "dir" ? `${found.named}/x.tsx` : found.named
      if (paths.some(glob => matchesGlob(probe, glob))) continue
      reported.add(found.named)
      problems.push(`${name}:${number} names ${found.named}, which none of its paths match`)
    }
  }
  return problems
}

export function checkRuleFiles(files: RuleFile[], srcEntry: SrcEntry) {
  const problems: string[] = []
  const srcWide: { name: string; size: number }[] = []
  for (const file of files.filter(f => inScope(f.name))) {
    const { paths, bodyStartLine } = parseRule(file.text)
    problems.push(...checkFile(file, paths, bodyStartLine, srcEntry))
    if (isSrcWide(paths)) srcWide.push({ name: file.name, size: charCount(file.text) })
  }
  const total = srcWide.reduce((sum, f) => sum + f.size, 0)
  if (total > MAX_SRC_WIDE_CHARS) {
    const list = srcWide.map(f => `${f.name} ${fmt(f.size)}`).join(", ")
    problems.push(
      `rule files every src/** session loads together are ${fmt(total)} chars (${fmt(total - MAX_SRC_WIDE_CHARS)} over ${fmt(MAX_SRC_WIDE_CHARS)}): ${list}`,
    )
  }
  return problems
}
