export interface Mp3Layout {
  audioStart: number
  bitrateKbps: number
  sampleRate: number
  samplesPerFrame: number
}

interface FrameHeader {
  bitrateKbps: number
  sampleRate: number
  samplesPerFrame: number
  length: number
}

const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const MPEG1_RATES = [44100, 48000, 32000]

export const id3Length = (head: Uint8Array) => {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0
  const size = (head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]
  const footer = head[5] & 0x10 ? 10 : 0
  return 10 + size + footer
}

const readHeader = (bytes: Uint8Array, at: number): FrameHeader | null => {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) return null
  const version = (bytes[at + 1] >> 3) & 3
  const layer = (bytes[at + 1] >> 1) & 3
  const bitrateIndex = bytes[at + 2] >> 4
  const rateIndex = (bytes[at + 2] >> 2) & 3
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null
  const mpeg1 = version === 3
  const bitrateKbps = (mpeg1 ? MPEG1_BITRATES : MPEG2_BITRATES)[bitrateIndex]
  const sampleRate = MPEG1_RATES[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4)
  const padding = (bytes[at + 2] >> 1) & 1
  const length = Math.floor(((mpeg1 ? 144_000 : 72_000) * bitrateKbps) / sampleRate) + padding
  return { bitrateKbps, sampleRate, samplesPerFrame: mpeg1 ? 1152 : 576, length }
}

const hasTag = (bytes: Uint8Array, from: number, to: number, tag: string) => {
  const codes = [...tag].map(c => c.charCodeAt(0))
  for (let i = from; i + codes.length <= Math.min(to, bytes.length); i++)
    if (codes.every((code, k) => bytes[i + k] === code)) return true
  return false
}

export const readLayout = (firstBytes: Uint8Array, id3End: number): Mp3Layout | null => {
  const header = readHeader(firstBytes, 0)
  if (!header) return null
  const end = header.length
  if (hasTag(firstBytes, 0, end, "Xing") || hasTag(firstBytes, 0, end, "VBRI")) return null
  const info = hasTag(firstBytes, 0, end, "Info")
  return {
    audioStart: id3End + (info ? header.length : 0),
    bitrateKbps: header.bitrateKbps,
    sampleRate: header.sampleRate,
    samplesPerFrame: header.samplesPerFrame,
  }
}

const bytesPerSecond = (layout: Mp3Layout) => (layout.bitrateKbps * 1000) / 8
const frameBytes = (layout: Mp3Layout) =>
  Math.ceil((bytesPerSecond(layout) * layout.samplesPerFrame) / layout.sampleRate)

export const clipRange = (layout: Mp3Layout, startSeconds: number, endSeconds: number) => {
  const perSecond = bytesPerSecond(layout)
  const frame = frameBytes(layout) + 1
  return {
    from: Math.max(layout.audioStart, layout.audioStart + Math.floor(startSeconds * perSecond) - frame),
    to: layout.audioStart + Math.ceil(endSeconds * perSecond) + 2 * frame,
  }
}

const matches = (header: FrameHeader | null, layout: Mp3Layout) =>
  header !== null && header.bitrateKbps === layout.bitrateKbps && header.sampleRate === layout.sampleRate

export const wholeFrames = (bytes: Uint8Array, start: number, layout: Mp3Layout) => {
  let at = start
  for (;;) {
    const header = readHeader(bytes, at)
    if (!header || !matches(header, layout) || at + header.length > bytes.length) return at
    at += header.length
  }
}

export const firstFrame = (bytes: Uint8Array, layout: Mp3Layout) => {
  for (let at = 0; at + 4 <= bytes.length; at++) {
    const header = readHeader(bytes, at)
    if (header && matches(header, layout) && matches(readHeader(bytes, at + header.length), layout)) return at
  }
  return -1
}
