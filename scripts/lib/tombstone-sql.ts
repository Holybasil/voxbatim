import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import ts from "typescript"

const TABLE_READ = /\b(?:from|join)\s+(units|knowledge_notes)\b(?:\s+(?:as\s+)?([a-z_][a-z0-9_]*))?/gi
const TABLE_REF = /\b(?:from|join)\s+[a-z_]/gi
const SET_OPERATOR = /\b(?:union|intersect|except)\b/gi
const NOT_ALIAS = new Set(
  "where join left right inner outer full cross natural lateral on using order group limit offset having union intersect except returning set for window fetch and or".split(
    " ",
  ),
)
const SOURCE = /\.(?:js|ts|tsx)$/
const SKIP = /\.test\.ts$/
const SELF = "scripts/lib/tombstone-sql.ts"

const scriptKind = (file: string) =>
  file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS

const blank = (text: string) => text.replace(/[^\n]/g, " ")

const literalsOf = (source: string, file: string) => {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file))
  const literals: { start: number; text: string }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const start = node.getStart(sourceFile)
      let text = source.slice(start, node.end)
      for (const span of ts.isTemplateExpression(node) ? node.templateSpans : []) {
        const from = span.expression.getFullStart() - start
        const to = span.expression.end - start
        text = text.slice(0, from) + blank(text.slice(from, to)) + text.slice(to)
      }
      literals.push({ start, text })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { sourceFile, literals }
}

const subqueries = (sql: string) => {
  const groups: { start: number; end: number }[] = []
  const open: number[] = []
  let quoted = false
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]
    if (c === "'") quoted = !quoted
    else if (quoted) continue
    else if (c === "(") open.push(i)
    else if (c === ")" && open.length) {
      const start = open.pop()!
      if (/^\s*(?:select|with)\b/i.test(sql.slice(start + 1, i))) groups.push({ start, end: i })
    }
  }
  return groups
}

const levelOf = (sql, groups, at) => {
  const enclosing = groups.filter(g => g.start < at && at < g.end).sort((a, b) => b.start - a.start)[0]
  const from = enclosing ? enclosing.start + 1 : 0
  const to = enclosing ? enclosing.end : sql.length
  let level = sql.slice(from, to)
  for (const g of groups)
    if (g.start > from && g.end < to)
      level =
        level.slice(0, g.start - from) +
        blank(level.slice(g.start - from, g.end - from + 1)) +
        level.slice(g.end - from + 1)
  const cuts = [0, ...[...level.matchAll(SET_OPERATOR)].map(m => m.index), level.length]
  const offset = at - from
  const segment = cuts.findIndex((cut, i) => cut <= offset && offset < cuts[i + 1])
  return level.slice(cuts[segment], cuts[segment + 1])
}

const filtered = (segment, table, alias) => {
  const qualified = name => new RegExp(`(^|[^\\w.])${name}\\.deleted_at\\s+is\\s+null\\b`, "i").test(segment)
  const unqualified = /(^|[^\w.])deleted_at\s+is\s+null\b/i.test(segment)
  if (!alias) return qualified(table) || unqualified
  return qualified(alias) || (unqualified && [...segment.matchAll(TABLE_REF)].length === 1)
}

export const findUnfiltered = (source: string, file: string) => {
  const { sourceFile, literals } = literalsOf(source, file)
  return literals.flatMap(({ start, text }) => {
    if (!/\bselect\b/i.test(text)) return []
    const groups = subqueries(text)
    return [...text.matchAll(TABLE_READ)].flatMap(match => {
      if (/\bdelete\s*$/i.test(text.slice(0, match.index))) return []
      const table = match[1].toLowerCase()
      const word = match[2]?.toLowerCase()
      const alias = word && !NOT_ALIAS.has(word) ? word : undefined
      if (filtered(levelOf(text, groups, match.index), table, alias)) return []
      const { line } = sourceFile.getLineAndCharacterOfPosition(start + match.index!)
      return [{ file, line: line + 1, table, alias }]
    })
  })
}

const sourcesUnder = (root, dir) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourcesUnder(root, path)
    return SOURCE.test(entry.name) && !SKIP.test(entry.name) && path !== SELF ? [path] : []
  })

export const scanTree = (root, dirs) =>
  dirs
    .flatMap(dir => sourcesUnder(root, dir))
    .flatMap(file => findUnfiltered(readFileSync(join(root, file), "utf-8"), relative(root, join(root, file))))
