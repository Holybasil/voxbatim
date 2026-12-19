import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = file => readFileSync(join(root, file), "utf-8")

describe("repository config", () => {
  it("keeps vitest to src/, so it never loads the node:test suites under scripts/", () => {
    const include = read("vitest.config.ts").match(/\binclude:\s*(\[[^\]]*\])/)
    assert.ok(include, "vitest.config.ts has no test.include")
    assert.deepEqual(JSON.parse(include[1]), ["src/**/*.test.ts"])
  })

  it("has tsc reject the TypeScript that Node's type stripping cannot run", () => {
    assert.equal(JSON.parse(read("tsconfig.json")).compilerOptions.erasableSyntaxOnly, true)
  })

  it("has pnpm-lock.yaml as its only lockfile", () => {
    assert.ok(existsSync(join(root, "pnpm-lock.yaml")), "pnpm-lock.yaml is missing")
    const others = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lockb", "bun.lock"].filter(file =>
      existsSync(join(root, file)),
    )
    assert.deepEqual(others, [], `remove ${others.join(", ")}: pnpm-lock.yaml is the only lockfile`)
  })

  it("pins pnpm as the package manager", () => {
    assert.match(JSON.parse(read("package.json")).packageManager ?? "", /^pnpm@/)
  })
})
