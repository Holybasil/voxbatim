"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { isStandalone } from "@/lib/push-client"
import { deviceName } from "@/lib/push-state"
import { recordingType, setAudioSession } from "@/lib/shadow-audio"
import { VAD_FRAME_MS, type VadLevels, type VadOptions, type VadStop, createVad, decibels } from "@/lib/shadow-vad"

export const SHADOW_FAILED = "Couldn’t score this. Try again."
export const SHADOW_DENIED = "Microphone is off for this site. Allow it in Settings."
export const SHADOW_DENIED_APP = "Microphone is off. Reopen the app to allow it."
export const SHADOW_DENIED_SAFARI = "Microphone is off. Please allow it in Website Settings."
export const SHADOW_SILENT = "Didn’t catch that. Try again."
export const SHADOW_NOT_HEARD = "Didn’t hear you, something wrong?"

export const MIN_RECORDING_MS = 500

const deniedMessage = () => {
  const device = deviceName(navigator.userAgent, navigator.maxTouchPoints)
  if (device !== "iPad" && device !== "iPhone") return SHADOW_DENIED
  if (isStandalone()) return SHADOW_DENIED_APP
  return /CriOS|FxiOS|EdgiOS/.test(navigator.userAgent) ? SHADOW_DENIED : SHADOW_DENIED_SAFARI
}

const holders = new Set<object>()

const hold = (owner: object) => {
  holders.add(owner)
  setAudioSession("play-and-record")
}

const letGo = (owner: object) => {
  holders.delete(owner)
  if (holders.size === 0) setAudioSession("playback")
}

const rmsOf = (analyser: AnalyserNode, samples: Float32Array<ArrayBuffer>) => {
  analyser.getFloatTimeDomainData(samples)
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.sqrt(sum / samples.length)
}

interface Take {
  generation: number
  startedAt: number
  stream: MediaStream
  recorder: MediaRecorder
  context: AudioContext
  sampler: number
  vad: ReturnType<typeof createVad>
  abort: AbortController
  stopped: Promise<Blob>
}

export interface Captured {
  generation: number
  live: () => boolean
  stop: VadStop | null
  stoppedAt: number
  tookMs: number
  spoke: boolean
  levels: VadLevels
  blob: Promise<Blob>
}

type Opened = { kind: "open"; generation: number; signal: AbortSignal } | { kind: "failed"; message: string } | null

interface CaptureEvents {
  onRecording: (startedAt: number) => void
  onReady?: () => void
  onEnded: (captured: Captured) => void
  onDiscarded: () => void
}

export const useShadowCapture = (vadOptions: VadOptions | undefined, events: CaptureEvents) => {
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const generation = useRef(0)
  const take = useRef<Take | null>(null)
  const starting = useRef<number | null>(null)
  const [owner] = useState(() => ({}))
  const latest = useRef(events)
  useEffect(() => {
    latest.current = events
  })

  const release = useCallback(
    (current: Take) => {
      window.clearInterval(current.sampler)
      if (current.recorder.state !== "inactive") current.recorder.stop()
      current.stream.getTracks().forEach(track => track.stop())
      current.context.close().catch(() => {})
      letGo(owner)
      setAnalyser(null)
    },
    [owner],
  )

  const discard = useCallback(() => {
    generation.current++
    if (starting.current !== null) {
      starting.current = null
      letGo(owner)
    }
    const current = take.current
    take.current = null
    if (current) {
      release(current)
      current.abort.abort()
    }
    latest.current.onDiscarded()
  }, [release, owner])

  const end = useCallback(
    (stop: VadStop | null) => {
      const current = take.current
      if (!current) return
      take.current = null
      const stoppedAt = performance.now()
      release(current)
      latest.current.onEnded({
        generation: current.generation,
        live: () => current.generation === generation.current,
        stop,
        stoppedAt,
        tookMs: Math.round(stoppedAt - current.startedAt),
        spoke: current.vad.spoke,
        levels: current.vad.levels(),
        blob: current.stopped,
      })
    },
    [release],
  )

  const finish = useCallback(() => end(null), [end])

  const open = useCallback(async (): Promise<Opened> => {
    const mine = generation.current
    hold(owner)
    let stream: MediaStream
    starting.current = mine
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      if (mine !== generation.current) return null
      starting.current = null
      letGo(owner)
      const denied =
        error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError")
      return { kind: "failed", message: denied ? deniedMessage() : SHADOW_FAILED }
    }
    if (mine !== generation.current) {
      stream.getTracks().forEach(track => track.stop())
      if (starting.current === null && !take.current) letGo(owner)
      return null
    }
    starting.current = null
    const type = recordingType()
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    const chunks: Blob[] = []
    recorder.ondataavailable = event => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    const context = new AudioContext()
    const node = context.createAnalyser()
    node.fftSize = 256
    const listener = context.createAnalyser()
    listener.fftSize = 2048
    const source = context.createMediaStreamSource(stream)
    source.connect(node)
    source.connect(listener)
    const samples = new Float32Array(listener.fftSize)
    const abort = new AbortController()
    const stopped = new Promise<Blob>(resolve => {
      const done = () => resolve(new Blob(chunks, { type: recorder.mimeType }))
      recorder.addEventListener("stop", done, { once: true })
      recorder.addEventListener("error", done, { once: true })
    })
    const current: Take = {
      generation: mine,
      startedAt: performance.now(),
      stream,
      recorder,
      context,
      sampler: 0,
      vad: createVad(vadOptions),
      abort,
      stopped,
    }
    recorder.addEventListener(
      "start",
      () => {
        if (take.current !== current) return
        current.startedAt = performance.now()
        let ready = false
        current.sampler = window.setInterval(() => {
          const stop = current.vad.push(performance.now() - current.startedAt, decibels(rmsOf(listener, samples)))
          if (!ready && current.vad.ready) {
            ready = true
            latest.current.onReady?.()
          }
          if (stop) end(stop)
        }, VAD_FRAME_MS)
        latest.current.onRecording(current.startedAt)
      },
      { once: true },
    )
    recorder.start()
    take.current = current
    setAnalyser(node)
    return { kind: "open", generation: mine, signal: abort.signal }
  }, [end, vadOptions, owner])

  const active = useCallback(() => take.current !== null || starting.current !== null, [])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && active()) discard()
    }
    document.addEventListener("visibilitychange", onHide)
    return () => document.removeEventListener("visibilitychange", onHide)
  }, [active, discard])

  return { analyser, open, finish, discard, active }
}
