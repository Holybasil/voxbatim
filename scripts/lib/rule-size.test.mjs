import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  EXEMPT_RULE_FILES,
  MAX_BULLET_CHARS,
  MAX_FILE_CHARS,
  MAX_SRC_WIDE_CHARS,
  charCount,
  checkRuleFiles,
  parseRule,
} from "./rule-size.mjs"

const DIR = "claude-config/rules"
const rule = (paths, body) => (paths ? `---\npaths:\n${paths.map(p => `  - "${p}"`).join("\n")}\n---\n${body}` : body)
const file = (name, paths, body) => ({ name: `${DIR}/${name}`, text: rule(paths, body) })

const SRC = {
  "lib/line-index.ts": "file",
  "lib/foo.ts": "file",
  "components/MentorDialog": "dir",
  "app/(site)/records": "dir",
  "app/(site)/records/page.tsx": "file",
  "app/podcasts/[slug]/page.tsx": "file",
  "stores/podcast.ts": "file",
}
const srcEntry = rel => SRC[rel] ?? null
const check = files => checkRuleFiles(files, srcEntry)

describe("limits", () => {
  it("are the agreed numbers", () => {
    assert.equal(MAX_FILE_CHARS, 14_000)
    assert.equal(MAX_BULLET_CHARS, 900)
    assert.equal(MAX_SRC_WIDE_CHARS, 8_000)
  })

  it("counts code points, not bytes or UTF-16 units", () => {
    assert.equal(charCount("a—b"), 3)
    assert.equal(charCount("𝒳"), 1)
    assert.equal(charCount("中文"), 2)
  })
})

describe("parseRule", () => {
  it("reads quoted and bare globs from frontmatter", () => {
    const { paths, bodyStartLine } = parseRule('---\npaths:\n  - "src/**"\n  - scripts/**\n---\n## Body\n')
    assert.deepEqual(paths, ["src/**", "scripts/**"])
    assert.equal(bodyStartLine, 6)
  })

  it("returns null paths for a file without frontmatter", () => {
    const { paths, bodyStartLine } = parseRule("## Body\n- a\n")
    assert.equal(paths, null)
    assert.equal(bodyStartLine, 1)
  })
})

describe("file size", () => {
  it("flags a file over 14,000 characters", () => {
    const body = "x".repeat(14_100)
    const problems = check([file("records.md", ["src/app/(site)/records/**"], body)])
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^claude-config\/rules\/records\.md is 14,1\d\d chars \(1\d\d over 14,000\)$/)
  })

  it("passes a file exactly at the limit", () => {
    const head = rule(["src/app/(site)/records/**"], "")
    const text = head + "x".repeat(14_000 - charCount(head))
    assert.deepEqual(check([{ name: `${DIR}/records.md`, text }]), [])
  })
})

describe("bullets", () => {
  it("flags a bullet over 900 characters with its line, a start and the overage", () => {
    const long = `- **The calendar** ${"y".repeat(1_000)}`
    const body = `## Records\n\n- short\n${long}\n`
    const problems = check([file("records.md", ["src/app/(site)/records/**"], body)])
    assert.equal(problems.length, 1)
    const over = charCount(long) - 900
    assert.equal(
      problems[0],
      `${DIR}/records.md:8 bullet is ${charCount(long).toLocaleString("en-US")} chars (${over} over 900): "**The calendar** ${"y".repeat(43)}…"`,
    )
  })

  it("treats indented bullets as bullets", () => {
    const body = `- top\n  - ${"z".repeat(950)}\n`
    const problems = check([file("x.md", ["src/app/(site)/records/**"], body)])
    assert.equal(problems.length, 1)
    assert.match(problems[0], /x\.md:6 bullet is 952 chars \(52 over 900\)/)
  })

  it("ignores long lines inside code fences and long non-bullet paragraphs", () => {
    const body = `\`\`\`\n- ${"z".repeat(950)}\n\`\`\`\n${"p".repeat(950)}\n`
    assert.deepEqual(check([file("x.md", ["src/app/(site)/records/**"], body)]), [])
  })
})

describe("src/** total", () => {
  it("flags files every frontend session loads when together they pass 8,000", () => {
    const a = file("a.md", ["src/**"], "a".repeat(4_500))
    const b = file("b.md", ["src/**"], "b".repeat(4_500))
    const narrow = file("c.md", ["src/lib/foo.ts"], "c".repeat(4_500))
    const problems = check([a, b, narrow])
    assert.equal(problems.length, 1)
    const total = charCount(a.text) + charCount(b.text)
    assert.match(problems[0], new RegExp(`together are ${total.toLocaleString("en-US")} chars`))
    assert.match(problems[0], /\(1,0\d\d over 8,000\)/)
    assert.match(problems[0], /a\.md/)
    assert.match(problems[0], /b\.md/)
    assert.doesNotMatch(problems[0], /c\.md/)
  })

  it("counts a file without frontmatter, which every session loads", () => {
    const a = file("a.md", ["src/**"], "a".repeat(4_500))
    const b = file("b.md", null, "b".repeat(4_500))
    assert.equal(check([a, b]).length, 1)
  })

  it("passes when together they stay under 8,000", () => {
    const a = file("a.md", ["src/**"], "a".repeat(3_000))
    const b = file("b.md", ["src/**"], "b".repeat(3_000))
    assert.deepEqual(check([a, b]), [])
  })
})

describe("named src paths", () => {
  it("flags a path its own globs do not match", () => {
    const body = "- Line numbers come from `src/lib/foo.ts`.\n"
    const problems = check([file("records.md", ["src/app/(site)/records/**"], body)])
    assert.deepEqual(problems, [`${DIR}/records.md:5 names src/lib/foo.ts, which none of its paths match`])
  })

  it("resolves a path written without the src/ prefix", () => {
    const body = "- See `lib/line-index.ts` and `stores/podcast.ts`.\n"
    const problems = check([file("records.md", ["src/lib/line-index.ts"], body)])
    assert.deepEqual(problems, [`${DIR}/records.md:5 names src/stores/podcast.ts, which none of its paths match`])
  })

  it("tests a directory by a file inside it", () => {
    const body = "- `components/MentorDialog` opens here.\n"
    assert.deepEqual(check([file("mentor.md", ["src/components/MentorDialog/**"], body)]), [])
    assert.deepEqual(check([file("mentor.md", ["src/components/Other/**"], body)]), [
      `${DIR}/mentor.md:5 names src/components/MentorDialog, which none of its paths match`,
    ])
  })

  it("matches (site) paths, brace globs, and [slug] segments against *", () => {
    const body = [
      "- `src/app/(site)/records/page.tsx` and `app/(site)/records`.",
      "- `app/podcasts/[slug]/page.tsx` too.",
      "",
    ].join("\n")
    assert.deepEqual(check([file("r.md", ["src/app/(site)/records/**", "src/app/podcasts/*/page.tsx"], body)]), [])
    assert.deepEqual(check([file("r.md", ["src/app/{(site),podcasts}/records/**", "src/app/podcasts/**"], body)]), [])
    assert.deepEqual(check([file("r.md", ["src/app/*/records/**", "src/app/*/*/page.tsx"], body)]), [])
  })

  it("ignores tokens that resolve to nothing under src/", () => {
    const body = "- POST `/api/units`, class `text-ink/60`, `page.tsx`, `missing/thing.ts`, all of `src/`.\n"
    assert.deepEqual(check([file("r.md", ["src/app/(site)/records/**"], body)]), [])
  })

  it("checks a src/ token even when it does not exist", () => {
    const body = "- `src/lib/gone.ts` was removed.\n"
    assert.deepEqual(check([file("r.md", ["src/app/**"], body)]), [
      `${DIR}/r.md:5 names src/lib/gone.ts, which none of its paths match`,
    ])
  })

  it("reports each path once per file", () => {
    const body = "- `src/lib/foo.ts`\n- `src/lib/foo.ts` again\n"
    assert.equal(check([file("r.md", ["src/app/**"], body)]).length, 1)
  })

  it("passes everything in a file without frontmatter", () => {
    assert.deepEqual(check([file("r.md", null, "- `src/lib/foo.ts`\n")]), [])
  })
})

describe("scope", () => {
  it("ignores the exempt files whatever they hold", () => {
    assert.deepEqual(EXEMPT_RULE_FILES, [
      "design.md",
      "backend-conventions.md",
      "data-contracts.md",
      "pipeline.md",
      "frontend-conventions.md",
    ])
    const huge = `- ${"x".repeat(20_000)} \`src/lib/foo.ts\`\n`
    const files = EXEMPT_RULE_FILES.map(name => file(name, ["src/**"], huge))
    assert.deepEqual(check(files), [])
  })

  it("keeps any other file in scope", () => {
    assert.equal(check([file("brand-new.md", ["src/app/**"], "x".repeat(14_500))]).length, 1)
  })

  it("ignores files that are not markdown", () => {
    assert.deepEqual(check([{ name: `${DIR}/notes.txt`, text: "x".repeat(20_000) }]), [])
  })
})
