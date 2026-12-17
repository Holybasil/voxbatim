"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import type { ShadowHint } from "@/lib/shadow-hint"
import { wordAudioUrl, wordsToFetch } from "@/lib/word-audio"

export const WORD_FAILED = "Couldn’t play this word."
const AT_ONCE = 2

export interface WordAudioCache {
  urls: Map<string, string>
  pending: Map<string, object>
}

export const createWordAudioCache = (): WordAudioCache => ({ urls: new Map(), pending: new Map() })

export const releaseWordAudio = (cache: WordAudioCache) => {
  cache.urls.forEach(url => URL.revokeObjectURL(url))
  cache.urls.clear()
  cache.pending.clear()
}

const fetchWord = async (cache: WordAudioCache, word: string) => {
  const mine = {}
  cache.pending.set(word, mine)
  try {
    const response = await fetch(wordAudioUrl(word))
    if (!response.ok) return
    const blob = await response.blob()
    if (cache.pending.get(word) === mine) cache.urls.set(word, URL.createObjectURL(blob))
  } catch {
    return
  } finally {
    if (cache.pending.get(word) === mine) cache.pending.delete(word)
  }
}

export const useWordAudio = ({
  cache: shared,
  onError,
}: {
  cache?: WordAudioCache
  onError?: (message: string) => void
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [own] = useState(createWordAudioCache)
  const cache = shared ?? own
  const [waiting, setWaiting] = useState<string | null>(null)
  const [sounding, setSounding] = useState<string | null>(null)

  const prefetch = useCallback(
    (hints: readonly (ShadowHint | null)[]) => {
      const queue = wordsToFetch(hints, new Set([...cache.urls.keys(), ...cache.pending.keys()]))
      const next = async (): Promise<void> => {
        const word = queue.shift()
        if (!word) return
        await fetchWord(cache, word)
        return next()
      }
      for (let i = 0; i < AT_ONCE; i++) void next()
    },
    [cache],
  )

  const speak = useCallback(
    (word: string) => {
      const element = audioRef.current
      if (!element) return
      if (sounding === word && !element.paused) {
        element.pause()
        return
      }
      const url = cache.urls.get(word)
      setWaiting(url ? null : word)
      setSounding(word)
      element.src = url ?? wordAudioUrl(word)
      element.currentTime = 0
      element.play().catch(() => {})
    },
    [cache, sounding],
  )

  const silence = useCallback(() => audioRef.current?.pause(), [])

  useEffect(() => {
    const element = audioRef.current
    if (!element) return
    const playing = () => setWaiting(null)
    const ended = () => {
      setWaiting(null)
      setSounding(null)
    }
    const failed = () => {
      ended()
      if (element.hasAttribute("src")) onError?.(WORD_FAILED)
    }
    element.addEventListener("playing", playing)
    element.addEventListener("pause", ended)
    element.addEventListener("ended", ended)
    element.addEventListener("error", failed)
    return () => {
      element.removeEventListener("playing", playing)
      element.removeEventListener("pause", ended)
      element.removeEventListener("ended", ended)
      element.removeEventListener("error", failed)
    }
  }, [onError])

  useEffect(() => {
    if (shared) return
    return () => releaseWordAudio(own)
  }, [shared, own])

  return { audioRef, prefetch, speak, silence, waiting, sounding }
}
