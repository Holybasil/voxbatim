import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { readArgs, usageOf } from "./cli-args.ts"

const OPTIONS = { check: { type: "boolean" }, from: { type: "string" } } as const

describe("readArgs", () => {
  it("parses the flags a script declares", () => {
    const { values, positionals } = readArgs(["--check", "--from", "abc"], OPTIONS)
    assert.equal(values!.check, true)
    assert.equal(values!.from, "abc")
    assert.deepEqual(positionals, [])
  })

  it("asks for help on --help or -h", () => {
    assert.deepEqual(readArgs(["--help"], OPTIONS), { help: true })
    assert.deepEqual(readArgs(["-h"], OPTIONS), { help: true })
  })

  it("rejects a misspelt flag instead of ignoring it", () => {
    assert.match(readArgs(["--chek"], OPTIONS).error!, /--chek/)
    assert.match(readArgs(["--check", "--dry-rn"], OPTIONS).error!, /--dry-rn/)
  })

  it("rejects a value flag given no value", () => {
    assert.ok(readArgs(["--from"], OPTIONS).error)
  })

  it("rejects positionals unless the script takes them", () => {
    assert.ok(readArgs(["some-slug"], OPTIONS).error)
    assert.deepEqual(readArgs(["some-slug"], OPTIONS, { allowPositionals: true }).positionals, ["some-slug"])
  })
})

describe("usageOf", () => {
  it("returns the header comment without its stars", () => {
    const source =
      "#!/usr/bin/env node\n\n/**\n * Does a thing.\n *\n *   node x.ts [--check]\n */\nimport x from 'y'\n/**\n * later\n */\n"
    assert.equal(usageOf(source), "Does a thing.\n\n  node x.ts [--check]")
  })
})
