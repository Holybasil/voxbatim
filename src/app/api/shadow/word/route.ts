import { type SynthesisOutcome, synthesize } from "@/lib/azure-speech"
import { byteRange, sayable } from "@/lib/azure-tts"
import { failure, requireUser } from "@/lib/require-user"
import { refuseNotSetUp } from "@/lib/set-up"

export const runtime = "nodejs"
export const maxDuration = 30

const KEPT_WORDS = 200
const CACHED = "private, max-age=2592000, immutable"
const synthesized = new Map<string, Promise<SynthesisOutcome>>()

const audioOf = (word: string) => {
  const held = synthesized.get(word)
  if (held) {
    synthesized.delete(word)
    synthesized.set(word, held)
    return held
  }
  const pending = synthesize(word)
  synthesized.set(word, pending)
  void pending.then(outcome => {
    if (outcome.kind !== "ok") synthesized.delete(word)
  })
  while (synthesized.size > KEPT_WORDS) synthesized.delete(synthesized.keys().next().value as string)
  return pending
}

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("shadowing")
  if (notSetUp) return notSetUp

  const word = new URL(request.url).searchParams.get("text") ?? ""
  if (!sayable(word)) return failure("unsayable word", 400)

  const outcome = await audioOf(word)
  if (outcome.kind === "busy" || outcome.kind === "quota") return failure("busy", 429)
  if (outcome.kind === "failed") {
    console.error("shadow word synthesis:", outcome.reason)
    return failure("synthesis failed", 502)
  }

  const size = outcome.audio.byteLength
  const headers = { "content-type": "audio/mpeg", "cache-control": CACHED, "accept-ranges": "bytes" }
  const range = byteRange(request.headers.get("range"), size)
  if (range === "unsatisfiable")
    return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } })
  if (range)
    return new Response(outcome.audio.slice(range.start, range.end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${range.start}-${range.end}/${size}` },
    })
  return new Response(outcome.audio, { headers: { ...headers, "content-length": String(size) } })
}
