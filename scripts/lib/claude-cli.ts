/**
 * Running a one-shot `claude -p` and handing back its answer text.
 *
 * Why the CLI and not the API SDK: these calls are offline, one-off, and iterated on — the prompt
 * gets rewritten and the whole episode re-translated several times before it is good. Billing that
 * to an already-paid subscription instead of a per-token invoice is what makes that iteration
 * comfortable.
 *
 * - **`--tools ""` and `--safe-mode` keep the fixed cost at ~2.7K tokens a call instead of ~35K.**
 *   `--tools ""` drops the tool definitions (~20K); `--allowed-tools ""` and `--disallowed-tools`
 *   only filter permissions and still send them. `--safe-mode` drops CLAUDE.md, plugins, their
 *   SessionStart hooks and MCP servers (~7.5K), which otherwise sit after the cache breakpoint and
 *   are written to the cache on every call and never read.
 * - **`--bare` is not the answer.** Its auth becomes strictly ANTHROPIC_API_KEY and OAuth is never
 *   read, which means paying per token. `--safe-mode` keeps the login.
 * - Run from a scratch directory; Node does the file I/O and the `claude` process has no reason to
 *   sit in the repo.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { accessSync, constants, mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"

const DEFAULT_TIMEOUT_MS = 5 * 60_000

export const CLAUDE_MISSING_EXIT = 3
const CLAUDE_MISSING = "`claude` CLI not found on PATH or at ~/.local/bin/claude"

const isExecutable = (path: string) => {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function findClaude(env: Record<string, string | undefined> = process.env): string | null {
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean)
  if (env.HOME) dirs.push(join(env.HOME, ".local", "bin"))
  return dirs.map(dir => join(dir, "claude")).find(isExecutable) ?? null
}

export function exitUnlessClaude() {
  if (findClaude()) return
  console.error(`✗ ${CLAUDE_MISSING}`)
  process.exit(CLAUDE_MISSING_EXIT)
}

interface ModelUsage {
  canonicalModel?: string
  inputTokens?: number
  cacheCreationInputTokens?: number
  cacheReadInputTokens?: number
  outputTokens?: number
}

export interface ClaudeOptions {
  systemPrompt?: string
  model?: string
  effort?: string
  timeoutMs?: number
  jsonSchema?: object
}

interface ClaudeReply {
  text: string
  structured: unknown
  tokens: Tokens
  model: string | null
}

let scratchDir
function getScratchDir() {
  if (!scratchDir) {
    scratchDir = mkdtempSync(join(tmpdir(), "claude-cli-"))
    process.on("exit", () => rmSync(scratchDir, { recursive: true, force: true }))
  }
  return scratchDir
}

/**
 * The model that actually answered, read out of the envelope rather than assumed from `--model`.
 *
 * `--model` takes an alias — "opus" — which the CLI resolves on its own, so the *request* is not an
 * observation of the *answer*. There is no top-level `model` field: the resolved id is a **key** of
 * `modelUsage`, and each entry repeats it as `canonicalModel`.
 *
 * A map rather than a string, because one turn can be billed to more than one model; taking the
 * first key would quietly record half the truth, so every distinct name is kept. Null when the
 * envelope carries none — recording nothing is honest, and recording a guess is the thing this
 * exists to stop.
 */
export const resolvedModel = (envelope): string | null => {
  const used = envelope?.modelUsage
  if (!used || typeof used !== "object") return null
  const names = [
    ...new Set(Object.entries(used as Record<string, ModelUsage | null>).map(([id, u]) => u?.canonicalModel ?? id)),
  ].sort()
  return names.length ? names.join("+") : null
}

export const NO_TOKENS = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }

export type Tokens = typeof NO_TOKENS

export const tokensUsed = (envelope): Tokens => {
  const used = envelope?.modelUsage
  if (!used || typeof used !== "object") return { ...NO_TOKENS }
  const totals = { ...NO_TOKENS }
  for (const u of Object.values(used as Record<string, ModelUsage | null>)) {
    totals.input += u?.inputTokens ?? 0
    totals.cacheWrite += u?.cacheCreationInputTokens ?? 0
    totals.cacheRead += u?.cacheReadInputTokens ?? 0
    totals.output += u?.outputTokens ?? 0
  }
  return totals
}

export const addTokens = (a: Tokens, b: Tokens): Tokens => ({
  input: a.input + b.input,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output,
})

export const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n)

export const formatTokens = (t: Tokens) =>
  `${compact(t.input + t.cacheWrite + t.cacheRead)} tokens in (${compact(t.cacheRead)} cached) · ${compact(t.output)} out`

export const childEnv = <E extends Record<string, string | undefined>>(env: E) => {
  if (env.ANTHROPIC_API_KEY)
    throw new Error("ANTHROPIC_API_KEY is set; claude -p would bill the key instead of the subscription. Unset it.")
  return { ...env, CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" }
}

export const exitDetail = (stdout: string, stderr: string) => {
  const err = stderr.trim()
  if (err) return err.slice(0, 400)
  let result
  try {
    result = JSON.parse(stdout)?.result
  } catch {}
  return (typeof result === "string" && result.trim() ? result : stdout).trim().slice(0, 400) || "(no output)"
}

export const claudeArgs = ({
  systemPrompt,
  model,
  effort,
  jsonSchema,
}: ClaudeOptions & { model: string; effort: string }) => [
  "--print",
  "--output-format",
  "json",
  "--model",
  model,
  "--effort",
  effort,
  "--tools",
  "",
  "--safe-mode",
  ...(systemPrompt ? ["--system-prompt", systemPrompt] : []),
  ...(jsonSchema ? ["--json-schema", JSON.stringify(jsonSchema)] : []),
]

const running = new Set<ChildProcess>()

export const stopRunningClaude = () => {
  for (const child of running) child.kill("SIGTERM")
}

/**
 * @param userPrompt sent on stdin, so nothing has to survive shell quoting
 */
export function runClaude(
  userPrompt: string,
  { systemPrompt, model = "opus", effort = "high", timeoutMs, jsonSchema }: ClaudeOptions = {},
): Promise<ClaudeReply> {
  const args = claudeArgs({ systemPrompt, model, effort, jsonSchema })
  const bin = findClaude()
  if (!bin) return Promise.reject(new Error(CLAUDE_MISSING))

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: getScratchDir(),
      env: childEnv(process.env),
      stdio: ["pipe", "pipe", "pipe"],
      timeout: timeoutMs ?? DEFAULT_TIMEOUT_MS,
    })
    running.add(child)

    /*
     * `setEncoding` is what keeps a multi-byte character whole, and without it the corruption is
     * silent in every direction. A `data` chunk is a Buffer, so `stdout += c` decodes **that chunk
     * alone**; a character straddling a chunk boundary loses both halves to U+FFFD. Measured across
     * the shipped library on 2026-09-11: **21 of 3940 translations**, in 6 of 7 episodes — one
     * example is `创业公司` arriving as `创␦␦␦公司`, three replacement characters for the three
     * bytes of `业`. Nothing caught it, because U+FFFD is a legal code point: the JSON parses, the
     * file is valid UTF-8, coverage is complete and every key matches a sentence. `setEncoding`
     * puts a `StringDecoder` on the stream, which holds an incomplete sequence until its rest
     * arrives. English-only output would never have shown this.
     */
    let stdout = ""
    let stderr = ""
    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", c => (stdout += c))
    child.stderr.on("data", c => (stderr += c))

    child.on("error", (err: NodeJS.ErrnoException) => {
      running.delete(child)
      reject(new Error(err.code === "ENOENT" ? CLAUDE_MISSING : `spawn failed: ${err.message}`))
    })

    child.on("close", (code, signal) => {
      running.delete(child)
      if (signal) return reject(new Error(`claude was killed by ${signal} (timeout?)`))
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${exitDetail(stdout, stderr)}`))

      let envelope
      try {
        envelope = JSON.parse(stdout)
      } catch {
        return reject(new Error(`claude did not return JSON: ${stdout.trim().slice(0, 400)}`))
      }
      // The envelope is Claude Code's session record; `result` is the model's free text. There is no
      // schema constraint on it — that is the price of not using the API's output_config.format.
      if (envelope.is_error) return reject(new Error(`claude reported an error: ${envelope.result ?? "(no detail)"}`))
      if (typeof envelope.result !== "string") return reject(new Error("claude returned no result text"))

      resolve({
        text: envelope.result,
        structured: envelope.structured_output ?? null,
        tokens: tokensUsed(envelope),
        model: resolvedModel(envelope),
      })
    })

    child.stdin.on("error", () => {}) // a crash on the far side surfaces via 'close', not here
    child.stdin.end(userPrompt)
  })
}
