import { assess } from "@/lib/azure-speech"
import { db } from "@/lib/db"
import { PRIVATE, failure, requireUser, unavailable } from "@/lib/require-user"
import { refuseNotSetUp } from "@/lib/set-up"
import { hasOriginal, saveOriginal } from "@/lib/shadow-db"
import { fetchClip, readAudioURL, readEpisodeRows } from "@/lib/shadow-files"
import { parseShadowForm } from "@/lib/shadow-payload"
import { transToSeconds } from "@/utils"

export const runtime = "nodejs"
export const maxDuration = 30

const nothingToSend = () => new Response(null, { status: 204, headers: PRIVATE })

export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("shadowing")
  if (notSetUp) return notSetUp

  const params = new URL(request.url).searchParams
  const slug = params.get("slug") ?? ""
  const line = Number(params.get("line"))
  const rows = await readEpisodeRows(slug)
  const row = rows && Number.isInteger(line) ? rows[line] : undefined
  if (!row) return failure("unknown sentence", 400)

  try {
    if (await hasOriginal(db(), slug, row.text)) return nothingToSend()
  } catch (error) {
    return unavailable("shadow original read", error)
  }

  const audioURL = await readAudioURL(slug)
  if (!audioURL) return nothingToSend()
  try {
    const clip = await fetchClip(audioURL, transToSeconds(row.startTime), transToSeconds(row.endTime))
    if (!clip) return nothingToSend()
    return new Response(clip, { headers: { ...PRIVATE, "content-type": "audio/mpeg" } })
  } catch (error) {
    console.error("shadow original clip:", error)
    return nothingToSend()
  }
}

export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth
  const notSetUp = refuseNotSetUp("shadowing")
  if (notSetUp) return notSetUp

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return failure("unusable payload", 400)
  }
  const parsed = await parseShadowForm(form)
  if (!parsed) return failure("unusable payload", 400)
  const rows = await readEpisodeRows(parsed.slug)
  if (!rows?.some(row => row.text === parsed.sentenceText)) return failure("unknown sentence", 400)

  const sql = db()
  try {
    if (await hasOriginal(sql, parsed.slug, parsed.sentenceText)) return nothingToSend()
  } catch (error) {
    return unavailable("shadow original read", error)
  }

  const outcome = await assess(parsed.wav, parsed.sentenceText)
  if (outcome.kind !== "ok") {
    console.error("shadow original assess:", outcome.kind === "quota" ? "quota" : outcome.reason)
    return failure(outcome.kind === "quota" ? "quota" : "assessment failed", 502)
  }
  try {
    await saveOriginal(sql, parsed.slug, parsed.sentenceText, outcome.assessment, parsed.audioMs)
  } catch (error) {
    return unavailable("shadow original write", error)
  }
  return nothingToSend()
}
