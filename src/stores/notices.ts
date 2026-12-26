import { create } from "zustand"

import { refusesUpFront } from "@/lib/db-paused"

export interface BrokenPiece {
  id: string
  pathname: string
  message: string
  retry: (() => void) | null
}

interface NoticesState {
  offline: boolean
  paused: boolean
  pausedUntil: string | null
  toastsBottom: number
  broken: BrokenPiece[]
  setOffline: (offline: boolean) => void
  setPaused: (until: string | null) => void
  setToastsBottom: (bottom: number) => void
  reportBroken: (piece: BrokenPiece) => void
  dismissBroken: (id: string) => void
  keepBrokenOn: (pathname: string) => void
}

const together = (first: BrokenPiece["retry"], second: BrokenPiece["retry"]) =>
  first && second
    ? () => {
        first()
        second()
      }
    : (second ?? first)

export const useNotices = create<NoticesState>(set => ({
  offline: false,
  paused: false,
  pausedUntil: null,
  toastsBottom: 0,
  broken: [],
  setOffline: offline => set(state => (state.offline === offline ? state : { offline })),
  setPaused: until =>
    set(state =>
      until === null
        ? state.paused
          ? { paused: false }
          : state
        : state.paused && state.pausedUntil === until
          ? state
          : { paused: true, pausedUntil: until },
    ),
  setToastsBottom: toastsBottom => set(state => (state.toastsBottom === toastsBottom ? state : { toastsBottom })),
  reportBroken: piece =>
    set(state => {
      const same = state.broken.find(entry => entry.id === piece.id && entry.pathname === piece.pathname)
      const entry = same ? { ...piece, retry: together(same.retry, piece.retry) } : piece
      return { broken: [...state.broken.filter(other => other.id !== piece.id), entry] }
    }),
  dismissBroken: id => set(state => ({ broken: state.broken.filter(entry => entry.id !== id) })),
  keepBrokenOn: pathname =>
    set(state =>
      state.broken.every(entry => entry.pathname === pathname)
        ? state
        : { broken: state.broken.filter(entry => entry.pathname === pathname) },
    ),
}))

export const markOffline = () => useNotices.getState().setOffline(true)

export const markPaused = (until: string) => useNotices.getState().setPaused(until)

export const markReachable = () => useNotices.getState().setPaused(null)

const knownPausedUntil = () => {
  const { paused, pausedUntil } = useNotices.getState()
  return paused ? pausedUntil : null
}

export const refusingUntil = () => {
  const until = knownPausedUntil()
  return refusesUpFront(until, Date.now()) ? until : null
}

const PROBE = "/voxbatim-glyph.svg"
let probing: Promise<boolean> | null = null

export const checkNetwork = (): Promise<boolean> => {
  probing ??= fetch(PROBE, { method: "HEAD", cache: "no-store" })
    .then(
      () => true,
      () => false,
    )
    .then(reachable => {
      useNotices.getState().setOffline(!reachable)
      probing = null
      return reachable
    })
  return probing
}

export const isChunkFailure = (error: unknown) => error instanceof Error && error.name === "ChunkLoadError"
