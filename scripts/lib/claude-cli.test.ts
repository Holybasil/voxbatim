/**
 * What this file locks down.
 *
 * Only the envelope readers are testable here — the rest of the module spawns a real `claude` process.
 * It is worth testing on its own because the field it produces is *provenance*: `index.zh.json`
 * records which model wrote the translations, and a provenance field that is quietly wrong is worse
 * than one that is absent, because nothing downstream can tell the difference.
 *
 * Three things can go wrong, and the shape of the envelope invites all three:
 *
 * 1. **Reading the request instead of the answer.** `--model` takes an alias ("opus") that the CLI
 *    resolves itself, which is how the previous hardcoded `MODEL = "claude-opus-5"` came to be an
 *    assumption. The envelope has no top-level `model` field at all; the resolved id is a **key** of
 *    `modelUsage`.
 *
 * 2. **Taking the first key.** `modelUsage` is a map because one turn can be billed to more than one
 *    model. `Object.keys(...)[0]` would record half of what happened and look completely normal.
 *
 * 3. **Inventing a value when there is none.** Absent or malformed `modelUsage` has to produce
 *    `null`, not a default — a default is exactly the bug being removed, reintroduced one layer down.
 */
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"

import {
  NO_TOKENS,
  addTokens,
  childEnv,
  claudeArgs,
  exitDetail,
  findClaude,
  formatTokens,
  resolvedModel,
  tokensUsed,
} from "./claude-cli.ts"

/** A real envelope fragment, captured from `claude --print --output-format json --model opus`. */
const oneModel = {
  modelUsage: {
    "claude-opus-5": {
      inputTokens: 2,
      outputTokens: 4,
      costUSD: 0.1618,
      canonicalModel: "claude-opus-5",
      provider: "firstParty",
    },
  },
}

describe("resolvedModel", () => {
  it("reads the model out of a real envelope", () => {
    assert.equal(resolvedModel(oneModel), "claude-opus-5")
  })

  it("prefers canonicalModel over the key it is filed under", () => {
    const envelope = { modelUsage: { opus: { canonicalModel: "claude-opus-5" } } }
    assert.equal(resolvedModel(envelope), "claude-opus-5")
  })

  it("falls back to the key when the entry carries no canonicalModel", () => {
    assert.equal(resolvedModel({ modelUsage: { "claude-opus-5": { outputTokens: 4 } } }), "claude-opus-5")
  })

  it("reports every model when a turn was billed to more than one", () => {
    const envelope = {
      modelUsage: {
        "claude-opus-5": { canonicalModel: "claude-opus-5" },
        "claude-haiku-4-5-20251001": { canonicalModel: "claude-haiku-4-5-20251001" },
      },
    }
    assert.equal(resolvedModel(envelope), "claude-haiku-4-5-20251001+claude-opus-5")
  })

  it("is stable regardless of key order, so a re-run does not rewrite the field", () => {
    const a = { modelUsage: { b: { canonicalModel: "b" }, a: { canonicalModel: "a" } } }
    const b = { modelUsage: { a: { canonicalModel: "a" }, b: { canonicalModel: "b" } } }
    assert.equal(resolvedModel(a), resolvedModel(b))
  })

  it("collapses two keys that resolve to the same canonical model", () => {
    const envelope = {
      modelUsage: {
        opus: { canonicalModel: "claude-opus-5" },
        "claude-opus-5": { canonicalModel: "claude-opus-5" },
      },
    }
    assert.equal(resolvedModel(envelope), "claude-opus-5")
  })

  for (const [label, envelope] of [
    ["a missing modelUsage", { result: "ok" }],
    ["an empty modelUsage", { modelUsage: {} }],
    ["a null modelUsage", { modelUsage: null }],
    ["a modelUsage that is not an object", { modelUsage: "claude-opus-5" }],
    ["a null envelope", null],
    ["an undefined envelope", undefined],
  ]) {
    it(`returns null for ${label}, rather than inventing one`, () => {
      assert.equal(resolvedModel(envelope), null)
    })
  }
})

const twoModels = {
  usage: { input_tokens: 2, cache_creation_input_tokens: 35146, cache_read_input_tokens: 0, output_tokens: 4 },
  modelUsage: {
    "claude-haiku-5-5": {
      inputTokens: 1174,
      outputTokens: 14,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      canonicalModel: "claude-haiku-5-5",
    },
    "claude-sonnet-5-5": {
      inputTokens: 2,
      outputTokens: 4,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 35146,
      canonicalModel: "claude-sonnet-5-5",
    },
  },
}

describe("tokensUsed", () => {
  it("sums every model in modelUsage, which the top-level usage leaves out", () => {
    assert.deepEqual(tokensUsed(twoModels), { input: 1176, cacheWrite: 35146, cacheRead: 0, output: 18 })
  })

  it("counts nothing for an envelope without modelUsage", () => {
    assert.deepEqual(tokensUsed({ result: "ok" }), NO_TOKENS)
    assert.deepEqual(tokensUsed(null), NO_TOKENS)
  })

  it("never hands back the shared zero object", () => {
    tokensUsed(null).input = 5
    assert.equal(NO_TOKENS.input, 0)
  })
})

describe("addTokens / formatTokens", () => {
  it("adds field by field", () => {
    const a = { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 }
    assert.deepEqual(addTokens(a, a), { input: 2, cacheWrite: 4, cacheRead: 6, output: 8 })
  })

  it("prints all prompt tokens, how many of them were cache reads, and the output", () => {
    assert.equal(
      formatTokens({ input: 1200, cacheWrite: 35146, cacheRead: 1_400_000, output: 950 }),
      "1.44M tokens in (1.40M cached) · 950 out",
    )
  })
})

describe("claudeArgs", () => {
  const args = claudeArgs({ systemPrompt: "SYS", model: "opus", effort: "high" })

  it("sends no tool definitions", () => {
    assert.equal(args[args.indexOf("--tools") + 1], "")
  })

  it("loads no CLAUDE.md, plugins, hooks or MCP servers, and keeps the subscription login", () => {
    assert.ok(args.includes("--safe-mode"))
    assert.ok(!args.includes("--bare"))
  })

  it("passes the system prompt, model and effort through", () => {
    assert.equal(args[args.indexOf("--system-prompt") + 1], "SYS")
    assert.equal(args[args.indexOf("--model") + 1], "opus")
    assert.equal(args[args.indexOf("--effort") + 1], "high")
  })

  it("omits --system-prompt when none is given", () => {
    assert.ok(!claudeArgs({ model: "opus", effort: "high" }).includes("--system-prompt"))
  })
})

describe("childEnv", () => {
  it("asks for the five-minute prompt cache, since every call is a single turn", () => {
    assert.equal(childEnv({}).CLAUDE_CODE_PROMPT_CACHE_TTL, "5m")
  })

  it("keeps the rest of the environment, which carries the login", () => {
    assert.equal(childEnv({ HOME: "/home/x", PATH: "/bin" }).HOME, "/home/x")
    assert.equal(childEnv({ HOME: "/home/x", PATH: "/bin" }).PATH, "/bin")
  })

  it("refuses to run with an API key in the environment, which would bill the key", () => {
    assert.throws(() => childEnv({ ANTHROPIC_API_KEY: "sk-test" }), /ANTHROPIC_API_KEY/)
    assert.doesNotThrow(() => childEnv({ ANTHROPIC_API_KEY: "" }))
  })
})

describe("exitDetail", () => {
  it("prefers stderr when there is any", () => {
    assert.equal(exitDetail('{"result":"x"}', " boom \n"), "boom")
  })

  it("reads the envelope's result when stderr is empty, since --output-format json reports errors on stdout", () => {
    assert.equal(exitDetail('{"type":"result","is_error":true,"result":"Invalid API key"}', ""), "Invalid API key")
  })

  it("falls back to raw stdout, then to a placeholder", () => {
    assert.equal(exitDetail("not json\n", ""), "not json")
    assert.equal(exitDetail("", ""), "(no output)")
  })
})

describe("findClaude", () => {
  const root = mkdtempSync(join(tmpdir(), "find-claude-"))
  after(() => rmSync(root, { recursive: true, force: true }))
  const place = (dir: string, mode = 0o755) => {
    mkdirSync(dir, { recursive: true })
    const path = join(dir, "claude")
    writeFileSync(path, "#!/bin/sh\n")
    chmodSync(path, mode)
    return path
  }
  const onPath = place(join(root, "bin"))
  const home = join(root, "home")
  const local = place(join(home, ".local", "bin"))
  const emptyHome = join(root, "empty-home")
  mkdirSync(emptyHome)

  it("takes the one on PATH first", () => {
    assert.equal(findClaude({ PATH: `/nonexistent:${join(root, "bin")}`, HOME: home }), onPath)
  })

  it("falls back to ~/.local/bin/claude when PATH has none, as in a non-interactive shell", () => {
    assert.equal(findClaude({ PATH: "/usr/bin:/bin", HOME: home }), local)
  })

  it("gives null when neither has one", () => {
    assert.equal(findClaude({ PATH: "/usr/bin:/bin", HOME: emptyHome }), null)
    assert.equal(findClaude({}), null)
  })

  it("skips a file that is not executable", () => {
    const plain = join(root, "plain")
    place(plain, 0o644)
    assert.equal(findClaude({ PATH: plain, HOME: emptyHome }), null)
  })
})
