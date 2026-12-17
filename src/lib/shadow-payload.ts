import type { ShadowHint } from "./shadow-hint"

const MAX_RECORDING_SECONDS = 30
export const MAX_TAKE_SECONDS = 29.5
export const SHADOW_SAMPLE_RATE = 16000
const BYTES_PER_MS = (SHADOW_SAMPLE_RATE * 2) / 1000
const WAV_HEADER_BYTES = 44
export const MAX_WAV_BYTES = WAV_HEADER_BYTES + (MAX_RECORDING_SECONDS + 1) * SHADOW_SAMPLE_RATE * 2

export interface ShadowForm {
  slug: string
  sentenceText: string
  wav: ArrayBuffer
  audioMs: number
}

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

export const parseShadowForm = async (form: FormData): Promise<ShadowForm | null> => {
  const slug = form.get("slug")
  const sentenceText = form.get("sentence")
  const audio = form.get("audio")
  if (typeof slug !== "string" || slug === "" || typeof sentenceText !== "string" || sentenceText === "") return null
  if (!(audio instanceof Blob) || audio.size <= WAV_HEADER_BYTES || audio.size > MAX_WAV_BYTES) return null
  const wav = await audio.arrayBuffer()
  const head = new Uint8Array(wav, 0, WAV_HEADER_BYTES)
  if (ascii(head, 0, 4) !== "RIFF" || ascii(head, 8, 4) !== "WAVE") return null
  return { slug, sentenceText, wav, audioMs: Math.round((wav.byteLength - WAV_HEADER_BYTES) / BYTES_PER_MS) }
}

const MAX_WORD_SECONDS = 8
const MAX_WORD_BYTES = WAV_HEADER_BYTES + MAX_WORD_SECONDS * SHADOW_SAMPLE_RATE * 2

interface WordForm extends ShadowForm {
  word: number
}

export const parseWordForm = async (form: FormData): Promise<WordForm | null> => {
  const word = form.get("word")
  const audio = form.get("audio")
  if (typeof word !== "string" || !/^\d+$/.test(word)) return null
  if (audio instanceof Blob && audio.size > MAX_WORD_BYTES) return null
  const parsed = await parseShadowForm(form)
  return parsed && { ...parsed, word: Number(word) }
}

export type ShadowScored = { id: string; lit: boolean[]; hints: (ShadowHint | null)[] } | { cutOff: true }

export type WordScored = { verdict: "right" | "wrong" | "other"; hint: ShadowHint } | { verdict: "unheard" }
