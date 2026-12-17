import { SAYABLE } from "../../shared/shadow.ts"

export const TTS_VOICE = "en-US-AvaNeural"
export const TTS_FORMAT = "audio-24khz-48kbitrate-mono-mp3"
const LONGEST_WORD = 40

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }

export const sayable = (word: string) => word.length <= LONGEST_WORD && SAYABLE.test(word)

export const wordSsml = (word: string) =>
  `<speak version="1.0" xml:lang="en-US"><voice name="${TTS_VOICE}"><prosody rate="-20%">${word.replace(
    /[&<>"']/g,
    char => XML_ESCAPES[char],
  )}</prosody></voice></speak>`

export const synthesisUrl = (region: string) => `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`

export const byteRange = (header: string | null, size: number) => {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (match[1] === "" && match[2] === "")) return null
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1])
  const end = match[1] === "" || match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1)
  return start >= size || start > end ? ("unsatisfiable" as const) : { start, end }
}
