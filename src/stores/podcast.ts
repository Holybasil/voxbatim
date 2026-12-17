import { createStore } from "zustand/vanilla"

import type { LineRange } from "../../shared/note-lines.ts"

export type Noting =
  | { stage: "select"; range: LineRange | null; draftId: string | null }
  | { stage: "write"; range: LineRange; draftId: string }

export interface PodcastStore {
  progress: number
  lineIndex: number
  drawerOpen: boolean
  drawerLine: number
  noting: Noting | null
  noteCardId: string | null
  followRequest: number
  changeProgress: (progress: number) => void
  changeLineIndex: (index: number) => void
  openDrawer: (index: number) => void
  closeDrawer: () => void
  startSelecting: (range: LineRange | null) => void
  changeSelection: (range: LineRange) => void
  startWriting: (range: LineRange, draftId: string) => void
  backToSelecting: () => void
  stopNoting: () => void
  openNoteCard: (id: string) => void
  closeNoteCard: () => void
  requestFollow: () => void
}

export interface PodcastArrival {
  progress: number
  lineIndex: number
}

export const createPodcastStore = (arrival: PodcastArrival = { progress: 0, lineIndex: 0 }) =>
  createStore<PodcastStore>()(set => ({
    progress: arrival.progress,
    lineIndex: arrival.lineIndex,
    drawerOpen: false,
    drawerLine: 0,
    noting: null,
    noteCardId: null,
    followRequest: 0,
    changeProgress: progress => {
      set({
        progress,
      })
    },
    changeLineIndex: lineIndex => {
      set(state => (state.lineIndex === lineIndex ? state : { lineIndex }))
    },
    openDrawer: drawerLine => {
      set({
        drawerOpen: true,
        drawerLine,
        noteCardId: null,
      })
    },
    closeDrawer: () => {
      set({
        drawerOpen: false,
      })
    },
    startSelecting: range => {
      set({ noting: { stage: "select", range, draftId: null }, noteCardId: null })
    },
    changeSelection: range => {
      set(state => (state.noting?.stage === "select" ? { noting: { ...state.noting, range } } : state))
    },
    startWriting: (range, draftId) => {
      set({ noting: { stage: "write", range, draftId }, noteCardId: null })
    },
    backToSelecting: () => {
      set(state =>
        state.noting?.stage === "write"
          ? { noting: { stage: "select", range: state.noting.range, draftId: state.noting.draftId } }
          : state,
      )
    },
    stopNoting: () => {
      set({ noting: null })
    },
    openNoteCard: noteCardId => {
      set({ noteCardId })
    },
    closeNoteCard: () => {
      set({ noteCardId: null })
    },
    requestFollow: () => {
      set(state => ({ followRequest: state.followRequest + 1 }))
    },
  }))
