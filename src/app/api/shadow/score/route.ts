import { daysUntilQuotaResets } from "@/lib/azure-quota"
import { assess } from "@/lib/azure-speech"
import { db } from "@/lib/db"
import { PRIVATE, failure, requireUser, unavailable } from "@/lib/require-user"
import { refuseNotSetUp } from "@/lib/set-up"
import { insertAttempt, readOriginal } from "@/lib/shadow-db"
import { readEpisodeRows } from "@/lib/shadow-files"
import { hintFor } from "@/lib/shadow-hint"
import { type ShadowScored, parseShadowForm } from "@/lib/shadow-payload"
import { judgeShadow } from "@/lib/shadow-verdict"

import { cutOffAtEnd } from "../../../../../shared/shadow.ts"

export const runtime = "nodejs"
export const maxDuration = 30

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
  const [originalRead, outcome] = await Promise.all([
    readOriginal(sql, parsed.slug, parsed.sentenceText).then(
      value => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    assess(parsed.wav, parsed.sentenceText, { spoken: true }),
  ])
  if (!originalRead.ok) return unavailable("shadow original read", originalRead.error)
  const original = originalRead.value

  if (outcome.kind === "quota")
    return Response.json({ error: "quota", backInDays: daysUntilQuotaResets(Date.now()) }, { status: 429 })
  if (outcome.kind === "failed") {
    console.error("shadow score assess:", outcome.reason)
    return failure("assessment failed", 502)
  }

  if (request.signal.aborted) return failure("abandoned", 409)
  const verdict = judgeShadow({ text: parsed.sentenceText, learner: outcome.assessment, original })
  if (cutOffAtEnd(verdict.words)) {
    const cut: ShadowScored = { cutOff: true }
    return Response.json(cut, { headers: PRIVATE })
  }
  const id = crypto.randomUUID()
  try {
    await insertAttempt(sql, {
      id,
      userId: auth.userId,
      slug: parsed.slug,
      sentenceText: parsed.sentenceText,
      verdict,
      assessment: outcome.assessment,
      audioMs: parsed.audioMs,
      raw: outcome.raw,
    })
  } catch (error) {
    return unavailable("shadow attempt write", error)
  }
  const hints = verdict.words.map((word, i) => {
    const heard = verdict.heard[i]
    if (word.lit || !heard) return null
    const original = word.original && word.original.error !== "Omission" ? word.original.phonemes : null
    return hintFor(word.text, heard, original)
  })
  const answer: ShadowScored = { id, lit: verdict.words.map(word => word.lit), hints }
  return Response.json(answer, { headers: PRIVATE })
}
