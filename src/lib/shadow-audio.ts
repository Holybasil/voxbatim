import { MAX_TAKE_SECONDS, SHADOW_SAMPLE_RATE } from "./shadow-payload"
import { trimSilence } from "./trim-silence"
import { wavFile } from "./wav"

export const shadowSamples = (samples: Float32Array, { trim }: { trim: boolean }) => {
  const capped = samples.subarray(0, Math.floor(MAX_TAKE_SECONDS * SHADOW_SAMPLE_RATE))
  return trim ? trimSilence(capped, SHADOW_SAMPLE_RATE) : capped
}

export const toShadowWav = async (encoded: ArrayBuffer, { trim = false } = {}): Promise<Blob> => {
  const decoded = await new OfflineAudioContext(1, 1, SHADOW_SAMPLE_RATE).decodeAudioData(encoded)
  const offline = new OfflineAudioContext(
    1,
    Math.max(1, Math.ceil(decoded.duration * SHADOW_SAMPLE_RATE)),
    SHADOW_SAMPLE_RATE,
  )
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  const rendered = await offline.startRendering()
  const kept = shadowSamples(rendered.getChannelData(0), { trim })
  return new Blob([wavFile(kept, SHADOW_SAMPLE_RATE).slice()], { type: "audio/wav" })
}

type AudioSessionType = "auto" | "playback" | "play-and-record"

export const setAudioSession = (type: AudioSessionType) => {
  try {
    const session = (navigator as Navigator & { audioSession?: { type: AudioSessionType } }).audioSession
    if (session) session.type = type
  } catch {}
}

export const recordingType = () =>
  ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type))
