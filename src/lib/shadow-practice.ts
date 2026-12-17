import type { ShadowLineRef, ShadowWord } from "./mentor-overview"

interface WordProgress {
  step: number
  heard: string[]
}

export type PractiseWord = ShadowWord & { done?: boolean }

export interface ShadowPracticeState {
  overviewId: string
  week: string
  words: PractiseWord[]
  word: string
  progress: Readonly<Record<string, WordProgress>>
  finished: string[]
  done: boolean
  ended: boolean
}

const FRESH: WordProgress = { step: 0, heard: [] }

const linesOf = (state: ShadowPracticeState) => state.words.find(entry => entry.word === state.word)?.lines ?? []

const progressOf = (state: ShadowPracticeState) => state.progress[state.word] ?? FRESH

export const startShadow = (input: {
  overviewId: string
  week: string
  words: PractiseWord[]
  word: string
}): ShadowPracticeState => ({ ...input, progress: {}, finished: [], done: false, ended: false })

export const currentLines = (state: ShadowPracticeState): ShadowLineRef[] => {
  const lines = linesOf(state)
  return state.done ? lines : lines.slice(0, progressOf(state).step + 1)
}

export const currentLine = (state: ShadowPracticeState): ShadowLineRef | null =>
  state.done ? null : (linesOf(state)[progressOf(state).step] ?? null)

export const canNext = (state: ShadowPracticeState) => {
  const line = currentLine(state)
  return line !== null && progressOf(state).heard.includes(line.sentence)
}

export const heard = (state: ShadowPracticeState, sentence: string): ShadowPracticeState => {
  const progress = progressOf(state)
  if (!linesOf(state).some(line => line.sentence === sentence) || progress.heard.includes(sentence)) return state
  return {
    ...state,
    progress: { ...state.progress, [state.word]: { ...progress, heard: [...progress.heard, sentence] } },
  }
}

export const next = (state: ShadowPracticeState): ShadowPracticeState => {
  if (!canNext(state)) return state
  const progress = progressOf(state)
  if (progress.step + 1 < linesOf(state).length) {
    return { ...state, progress: { ...state.progress, [state.word]: { ...progress, step: progress.step + 1 } } }
  }
  return { ...state, done: true, finished: [...new Set([...state.finished, state.word])] }
}

export const choose = (state: ShadowPracticeState, word: string): ShadowPracticeState =>
  state.words.some(entry => entry.word === word)
    ? { ...state, word, done: state.finished.includes(word) && state.word === word ? state.done : false }
    : state

export const othersLeft = (state: ShadowPracticeState) =>
  state.words
    .filter(entry => !entry.done)
    .map(entry => entry.word)
    .filter(word => word !== state.word && !state.finished.includes(word))
