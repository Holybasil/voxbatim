import { create } from "zustand"

export interface BrokenPiece {
  id: string
  pathname: string
  message: string
  retry: (() => void) | null
}

interface NoticesState {
  offline: boolean
  broken: BrokenPiece[]
  setOffline: (offline: boolean) => void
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
  broken: [],
  setOffline: offline => set(state => (state.offline === offline ? state : { offline })),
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
