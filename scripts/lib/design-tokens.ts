const ALWAYS_TOKENIZED = new Set(["text", "leading"])

const COLOR_PREFIXES = new Set([
  "bg",
  "border",
  "border-x",
  "border-y",
  "border-s",
  "border-e",
  "border-t",
  "border-r",
  "border-b",
  "border-l",
  "ring",
  "ring-offset",
  "inset-ring",
  "outline",
  "fill",
  "stroke",
  "decoration",
  "divide",
  "accent",
  "caret",
  "shadow",
  "inset-shadow",
  "drop-shadow",
  "text-shadow",
  "from",
  "via",
  "to",
])

const ARBITRARY_CLASS = /(?<![\w\-\[(])(?<prefix>[a-z]+(?:-[a-z]+)*)-(?<value>\[[^\]\s"'`]+\]|\([^)\s"'`]+\))/g

const COLOR_SYNTAX =
  /#[0-9a-f]{3,8}(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|--color-|^color:|\b(?:black|white)\b/i

type TokenViolation = { line: number; token: string; reason?: string; property?: string }

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length

export const findArbitraryClassViolations = (source: string) => {
  const violations: TokenViolation[] = []
  for (const match of source.matchAll(ARBITRARY_CLASS)) {
    const { prefix, value } = match.groups!
    const inner = value.slice(1, -1)
    let reason: string | null = null
    if (ALWAYS_TOKENIZED.has(prefix)) reason = prefix === "leading" ? "line height" : "font size or text colour"
    else if (COLOR_PREFIXES.has(prefix) && (value.startsWith("(") || COLOR_SYNTAX.test(inner))) reason = "colour"
    if (reason) violations.push({ line: lineOf(source, match.index), token: match[0], reason })
  }
  return violations
}

export const SPACING_SCALE = new Set(["0", "px", "1", "2", "3", "4", "6", "8", "12"])

const SPACING_CLASS =
  /(?<![\w\-[(.])(?<prefix>[pm][xytblrse]?|gap(?:-[xy])?|space-[xy])-(?<value>\d+(?:\.\d+)?|px)(?![\w.\-\]/])/g

export const findOffScaleSpacing = (source: string) => {
  const violations: TokenViolation[] = []
  for (const match of source.matchAll(SPACING_CLASS)) {
    if (SPACING_SCALE.has(match.groups!.value)) continue
    violations.push({ line: lineOf(source, match.index), token: match[0] })
  }
  return violations
}

const blank = (text: string) => text.replace(/[^\n]/g, " ")

const withoutCommentsAndTheme = (css: string) => {
  let out = css.replace(/\/\*[\s\S]*?\*\//g, blank)
  for (const theme of out.matchAll(/@theme\b[^{]*\{/g)) {
    const close = out.indexOf("}", theme.index + theme[0].length)
    const end = close === -1 ? out.length : close + 1
    out = out.slice(0, theme.index) + blank(out.slice(theme.index, end)) + out.slice(end)
  }
  return out
}

const DECLARATION = /(?<![\w-])(?<property>[a-z-]+)\s*:(?<value>[^;{}]+)/g

const COLOR_LITERAL =
  /#[0-9a-f]{3,8}(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|\b(?:black|white)\b/gi

export const findCssColorLiterals = (css: string) => {
  const scanned = withoutCommentsAndTheme(css)
  const literals: TokenViolation[] = []
  for (const declaration of scanned.matchAll(DECLARATION)) {
    const { property, value } = declaration.groups!
    const valueStart = declaration.index + declaration[0].length - value.length
    for (const literal of value.matchAll(COLOR_LITERAL)) {
      literals.push({ line: lineOf(scanned, valueStart + literal.index), token: literal[0], property })
    }
  }
  return literals
}

const withoutComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[\s{(,;])\/\/[^\n]*/gm, (match, lead) => lead + blank(match.slice(lead.length)))

const RADIUS_CLASS =
  /(?<=^|[\s"'`{:!])rounded(?:-(?:tl|tr|bl|br|ss|se|es|ee|[tblrse]))?(?:-(?<value>[\w.]+|\[[^\]\s"'`]+\]|\([^)\s"'`]+\)))?(?![\w\-[(])/g
const RADIUS_PROPERTY = /\[border-radius:/g
const RADIUS_VARIABLE = /var\(--radius-(?<name>[\w-]+)\)/g

export const findOffScaleRadius = (source: string, { radii }: { radii: string[] }) => {
  const allowed = new Set(["full", "none", ...radii])
  const scanned = withoutComments(source)
  const violations: TokenViolation[] = []
  for (const match of scanned.matchAll(RADIUS_CLASS)) {
    if (allowed.has(match.groups!.value)) continue
    violations.push({ line: lineOf(scanned, match.index), token: match[0] })
  }
  for (const match of scanned.matchAll(RADIUS_PROPERTY)) {
    violations.push({ line: lineOf(scanned, match.index), token: match[0] })
  }
  for (const match of scanned.matchAll(RADIUS_VARIABLE)) {
    if (radii.includes(match.groups!.name)) continue
    violations.push({ line: lineOf(scanned, match.index), token: match[0] })
  }
  return violations.sort((a, b) => a.line - b.line)
}

const WEIGHT_NAMES = "thin|extralight|light|semibold|bold|extrabold|black"

export const findTypographyViolations = (
  source: string,
  { sizes, tracking = [] }: { sizes: string[]; tracking?: string[] },
) => {
  const size = sizes.join("|")
  const rules: [RegExp, string][] = [
    [new RegExp(String.raw`(?<![\w\-\[(.])leading-[\w.]+(?![\w\-\[(])`, "g"), "line height comes from the size token"],
    [
      new RegExp(String.raw`(?<![\w\-\[(.])tracking-[\w.]+(?![\w\-\[(])`, "g"),
      "letter spacing comes from the size token",
    ],
    [
      new RegExp(String.raw`(?<![\w\-\[(.])font-(?:${WEIGHT_NAMES}|\[[^\]\s"'\`]+\]|\([^)\s"'\`]+\))(?![\w-])`, "g"),
      "weight is font-normal or font-medium",
    ],
    [
      new RegExp(String.raw`(?<![^\s"'\x60{])(?:[\w\-\[\]&*>~=.()/@]+:)+text-(?:${size})(?![\w-])`, "g"),
      "a size never changes per breakpoint",
    ],
    [
      new RegExp(String.raw`(?<![\w\-\[(.])text-(?:${size})\/[\w.\[\]()-]+`, "g"),
      "line height comes from the size token",
    ],
  ]
  const scanned = withoutComments(source)
  const violations: TokenViolation[] = []
  for (const [pattern, reason] of rules) {
    for (const match of scanned.matchAll(pattern)) {
      if (tracking.includes(match[0])) continue
      violations.push({ line: lineOf(scanned, match.index), token: match[0], reason })
    }
  }
  return violations.sort((a, b) => a.line - b.line)
}

const Z_CLASS = /(?<=^|[\s"'`{:!])-?z-(?:\d+|\[[^\]\s"'`]+\]|\([^)\s"'`]+\))(?![\w-])/g
const Z_PROPERTY = /\[z-index:[^\]\s"'`]+\]/g
const Z_SCRIPT = /["']?\bzIndex["']?\s*[:=]\s*["'`]?-?\d+|setProperty\(\s*["'`]z-index["'`]/g
const Z_CSS = /(?<![\w\-[])z-index\s*:(?!\s*var\(--z-index-[a-z-]+\)\s*[;}"'`\n])[^;}"'`\n]+/g

export const findZIndexLiterals = (source: string, kind?: string) => {
  const scanned = kind === "css" ? withoutCommentsAndTheme(source) : withoutComments(source)
  const patterns = kind === "css" ? [Z_CSS, Z_CLASS] : [Z_CLASS, Z_PROPERTY, Z_SCRIPT, Z_CSS]
  const violations: TokenViolation[] = []
  for (const pattern of patterns) {
    for (const match of scanned.matchAll(pattern)) {
      violations.push({ line: lineOf(scanned, match.index), token: match[0] })
    }
  }
  return violations.sort((a, b) => a.line - b.line)
}
