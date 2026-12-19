#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/snapshot-lines.ts <slug> --line <N> [--out <png>]
 */
import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { readCsv } from "../lib/csv.ts"
import { timestampToSeconds } from "../lib/vtt-to-sentences.ts"

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const PORT = 3001
const ORIGIN = `http://localhost:${PORT}`
const WIDTH = 800
const HEIGHT = 600
const MIN_PNG_BYTES = 20_000

const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const slug = args.find((a, i) => !a.startsWith("--") && !["--line", "--out"].includes(args[i - 1]))
const line = Number(flag("--line"))
const out = flag("--out") ?? join("routine/runs", slug ?? "", `line-${line}.png`)
const cleanups: (() => unknown)[] = []
const cleanUp = async () => {
  for (const clean of cleanups.reverse()) await clean()
}
const fail = async msg => {
  console.error(`✗ ${msg}`)
  await cleanUp()
  process.exit(1)
}
if (!slug || !Number.isInteger(line) || line < 1)
  await fail("Usage: node scripts/routine/snapshot-lines.ts <slug> --line <N> [--out <png>]")

const rows = readCsv(join("public/podcast-folder", slug!, "index.csv"))
const row = rows[line - 1]
if (!row) await fail(`${slug} has ${rows.length} lines, not ${line}`)
const start = timestampToSeconds(row.startTime)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const reachable = () =>
  fetch(ORIGIN, { signal: AbortSignal.timeout(3000) }).then(
    () => true,
    () => false,
  )
const listener = () =>
  spawnSync("lsof", ["-nP", `-iTCP:${PORT}`, "-sTCP:LISTEN", "-t"], { encoding: "utf-8" }).stdout.trim()

async function ensureServer() {
  if (listener()) {
    for (let waited = 0; waited < 120_000; waited += 1000) {
      if (await reachable()) return
      await sleep(1000)
    }
    await fail(`port ${PORT} has a listener that did not answer within 120s; not starting another server`)
  }
  const dev = spawn("pnpm", ["dev"], { detached: true, stdio: "ignore" })
  let owners: number[] = []
  cleanups.push(() => {
    for (const pid of [-dev.pid!, ...owners])
      try {
        process.kill(pid, "SIGTERM")
      } catch {}
  })
  for (let waited = 0; waited < 120_000; waited += 1000) {
    if (await reachable()) {
      owners = listener().split("\n").filter(Boolean).map(Number)
      return
    }
    await sleep(1000)
  }
  await fail(`pnpm dev did not answer on ${ORIGIN} within 120s`)
}

async function startChrome() {
  const profile = mkdtempSync(join(tmpdir(), "snapshot-lines-"))
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  )
  cleanups.push(async () => {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      const exited = new Promise(resolve => chrome.once("exit", resolve))
      chrome.kill("SIGTERM")
      await exited
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  return new Promise<string>((resolve, reject) => {
    let err = ""
    const timer = setTimeout(() => reject(new Error(`Chrome did not start: ${err.slice(-300)}`)), 20_000)
    chrome.stderr.on("data", chunk => {
      err += chunk
      const match = err.match(/DevTools listening on (ws:\/\/\S+)/)
      if (!match) return
      clearTimeout(timer)
      resolve(match[1])
    })
    chrome.on("exit", code => reject(new Error(`Chrome exited with ${code}: ${err.slice(-300)}`)))
  })
}

interface Browser {
  send: <T = unknown>(method: string, params?: object, sessionId?: string) => Promise<T>
  close: () => void
}

function connect(url: string) {
  const socket = new WebSocket(url)
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let next = 0
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data)
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.reject(new Error(message.error.message))
    else waiter.resolve(message.result)
  })
  const send = <T = unknown>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      const id = ++next
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  return new Promise<Browser>((resolve, reject) => {
    socket.addEventListener("open", () => resolve({ send, close: () => socket.close() }))
    socket.addEventListener("error", () => reject(new Error(`could not connect to ${url}`)))
  })
}

const probe = (index, seconds) => `(() => {
  const audio = document.querySelector("audio")
  if (!audio || audio.readyState < 1) return { ready: false, why: "audio not loaded" }
  if (Math.abs(audio.currentTime - ${seconds}) > 1) {
    audio.currentTime = ${seconds}
    return { ready: false, why: "not seeked to the line yet" }
  }
  const target = document.querySelector('[data-index="${index}"]')
  if (!target) return { ready: false, why: "line not rendered" }
  const box = target.getBoundingClientRect()
  const visible = box.top >= 0 && box.bottom <= innerHeight
  return { ready: visible, why: visible ? "" : "line is off screen" }
})()`

try {
  await ensureServer()
  const browser = await connect(await startChrome())
  cleanups.push(() => browser.close())
  const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true })
  const page = <T = unknown>(method: string, params: object) => browser.send<T>(method, params, sessionId)
  await page("Emulation.setDeviceMetricsOverride", {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await page("Page.navigate", {
    url: `${ORIGIN}/podcasts/${slug}`,
  })
  let state = { ready: false, why: "page not loaded" }
  for (let waited = 0; waited < 45_000 && !state.ready; waited += 500) {
    await sleep(500)
    const { result } = await page<{ result: { value?: typeof state } }>("Runtime.evaluate", {
      expression: probe(line - 1, start + 0.05),
      returnByValue: true,
    }).catch(() => ({ result: { value: state } }))
    state = result.value ?? state
  }
  if (!state.ready) await fail(`line ${line} never came into view: ${state.why}`)
  await sleep(800)
  const { data } = await page<{ data: string }>("Page.captureScreenshot", { format: "png" })
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, Buffer.from(data, "base64"))
  if (statSync(out).size < MIN_PNG_BYTES) await fail(`${out} is ${statSync(out).size} bytes, which is a blank page`)
  console.log(`✓ ${out}  line ${line} at ${row.startTime}: ${row.text.slice(0, 80)}`)
} catch (error) {
  await fail((error as Error).message)
}
await cleanUp()
if (listener() && !(await reachable())) console.error(`! port ${PORT} still has a listener: ${listener()}`)
process.exit(0)
