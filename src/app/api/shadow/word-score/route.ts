import { parseAssessment, parseRecognition } from "@/lib/azure-pronunciation"
import { daysUntilQuotaResets } from "@/lib/azure-quota"
import { type SpeechOutcome, speech } from "@/lib/azure-speech"
import { PRIVATE, failure, requireUser } from "@/lib/require-user"
import { refuseNotSetUp } from "@/lib/set-up"
import { readEpisodeRows } from "@/lib/shadow-files"
import { parseWordForm } from "@/lib/shadow-payload"
import { judgeWord } from "@/lib/word-verdict"

export const runtime = "nodejs"
export const maxDuration = 30

const retried = async (outcome: SpeechOutcome, again: () => Promise<SpeechOutcome>) =>
  outcome.kind === "busy" ? again() : outcome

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
  const parsed = await parseWordForm(form)
  if (!parsed) return failure("unusable payload", 400)
  const rows = await readEpisodeRows(parsed.slug)
  if (!rows?.some(row => row.text === parsed.sentenceText)) return failure("unknown sentence", 400)
  const token = parsed.sentenceText.split(/\s+/).filter(Boolean)[parsed.word]
  if (!token) return failure("unknown word", 400)

  const scoreIt = () => speech(parsed.wav, { reference: token, spoken: true })
  const hearIt = () => speech(parsed.wav)
  const [scoredFirst, heardFirst] = await Promise.all([scoreIt(), hearIt()])
  const scored = await retried(scoredFirst, scoreIt)
  const heard = await retried(heardFirst, hearIt)

  if (scored.kind === "quota" || heard.kind === "quota")
    return Response.json({ error: "quota", backInDays: daysUntilQuotaResets(Date.now()) }, { status: 429 })
  if (scored.kind !== "ok" || heard.kind !== "ok") {
    const reasons = [scored, heard].map(outcome => (outcome.kind === "failed" ? outcome.reason : outcome.kind))
    console.error("shadow word score:", reasons.join(" / "))
    return failure("assessment failed", 502)
  }
  if (request.signal.aborted) return failure("abandoned", 409)
  const verdict = judgeWord({ token, learner: parseAssessment(scored.raw), heard: parseRecognition(heard.raw) })
  return Response.json(verdict, { headers: PRIVATE })
}
