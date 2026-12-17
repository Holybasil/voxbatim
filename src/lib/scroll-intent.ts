export const SCROLL_INTENT_THRESHOLD = 6

export interface ScrollIntentState {
  hidden: boolean
  dir: -1 | 0 | 1
  travelled: number
  fromTop: number
  top: number
}

export type ScrollIntentEvent =
  { type: "intent"; delta: number } | { type: "scroll"; top: number } | { type: "reset"; top: number }

export const initialScrollIntent = (top = 0): ScrollIntentState => ({
  hidden: false,
  dir: 0,
  travelled: 0,
  fromTop: top,
  top,
})

const settle = (state: ScrollIntentState, revealWithin: number): ScrollIntentState => {
  if (state.top < revealWithin) return state.hidden ? { ...state, hidden: false } : state
  if (state.dir === 0 || state.travelled < SCROLL_INTENT_THRESHOLD || state.top === state.fromTop) return state
  const hidden = state.dir > 0
  return hidden === state.hidden ? state : { ...state, hidden }
}

export const nextScrollIntent = (
  state: ScrollIntentState,
  event: ScrollIntentEvent,
  revealWithin: number,
): ScrollIntentState => {
  if (event.type === "reset") return initialScrollIntent(event.top)
  if (event.type === "scroll") return settle({ ...state, top: event.top }, revealWithin)
  if (event.delta === 0) return state
  const dir: 1 | -1 = event.delta > 0 ? 1 : -1
  const base = dir === state.dir ? state : { ...state, dir, travelled: 0, fromTop: state.top }
  return settle({ ...base, travelled: base.travelled + Math.abs(event.delta) }, revealWithin)
}
