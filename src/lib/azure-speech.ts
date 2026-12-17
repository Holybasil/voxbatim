import "server-only"

import {
  type Assessment,
  assessmentHeader,
  assessmentUrl,
  isQuotaFailure,
  parseAssessment,
} from "./azure-pronunciation"
import { TTS_FORMAT, synthesisUrl, wordSsml } from "./azure-tts"

export const ASSESS_TIMEOUT_MS = 15_000
export const SYNTHESIS_TIMEOUT_MS = 10_000

export type AssessOutcome =
  { kind: "ok"; assessment: Assessment; raw: unknown } | { kind: "quota" } | { kind: "failed"; reason: string }

export type SynthesisOutcome =
  { kind: "ok"; audio: ArrayBuffer } | { kind: "busy" } | { kind: "quota" } | { kind: "failed"; reason: string }

export type SpeechOutcome =
  { kind: "ok"; raw: unknown } | { kind: "busy" } | { kind: "quota" } | { kind: "failed"; reason: string }

export const speech = async (
  wav: ArrayBuffer,
  { reference, spoken = false }: { reference?: string; spoken?: boolean } = {},
): Promise<SpeechOutcome> => {
  const key = process.env.AZURE_SPEECH_KEY
  const region = process.env.AZURE_SPEECH_REGION
  if (!key || !region) return { kind: "failed", reason: "AZURE_SPEECH_KEY or AZURE_SPEECH_REGION is not set" }
  try {
    const response = await fetch(assessmentUrl(region), {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000",
        ...(reference === undefined ? {} : { "Pronunciation-Assessment": assessmentHeader(reference, { spoken }) }),
        Accept: "application/json",
      },
      body: wav,
      signal: AbortSignal.timeout(ASSESS_TIMEOUT_MS),
    })
    const body = await response.text()
    if (isQuotaFailure(response.status, body)) return { kind: "quota" }
    if (response.status === 429) return { kind: "busy" }
    if (!response.ok) return { kind: "failed", reason: `${response.status} ${body.slice(0, 200)}` }
    return { kind: "ok", raw: JSON.parse(body) }
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) }
  }
}

export const assess = async (
  wav: ArrayBuffer,
  text: string,
  { spoken = false }: { spoken?: boolean } = {},
): Promise<AssessOutcome> => {
  const outcome = await speech(wav, { reference: text, spoken })
  if (outcome.kind === "busy") return { kind: "failed", reason: "429 busy" }
  if (outcome.kind !== "ok") return outcome
  const assessment = parseAssessment(outcome.raw)
  return assessment
    ? { kind: "ok", assessment, raw: outcome.raw }
    : { kind: "failed", reason: `unusable: ${JSON.stringify(outcome.raw).slice(0, 200)}` }
}

export const synthesize = async (word: string): Promise<SynthesisOutcome> => {
  const key = process.env.AZURE_SPEECH_KEY
  const region = process.env.AZURE_SPEECH_REGION
  if (!key || !region) return { kind: "failed", reason: "AZURE_SPEECH_KEY or AZURE_SPEECH_REGION is not set" }
  try {
    const response = await fetch(synthesisUrl(region), {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": TTS_FORMAT,
        "User-Agent": "voxbatim",
      },
      body: wordSsml(word),
      signal: AbortSignal.timeout(SYNTHESIS_TIMEOUT_MS),
    })
    if (response.status === 429) return { kind: "busy" }
    if (!response.ok) {
      const body = await response.text()
      if (isQuotaFailure(response.status, body)) return { kind: "quota" }
      return { kind: "failed", reason: `${response.status} ${body.slice(0, 200)}` }
    }
    return { kind: "ok", audio: await response.arrayBuffer() }
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) }
  }
}
