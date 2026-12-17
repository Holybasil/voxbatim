const NO_KEYBOARD_PX = 60
const PROVISIONAL_SHARE = 0.65

type Segment = {
  startTop: number
  scrolled: boolean
  sawKeyboard: boolean
  expired: boolean
  focused: boolean
}

export type RoomState = {
  segment: Segment | null
  keyboard: number
  lastKeyboard: number
  pressedTop: number | null
}

export type RoomEvent =
  | { type: "press"; top: number }
  | { type: "focusIn"; top: number }
  | { type: "focusOut"; inside: boolean }
  | { type: "keyboard"; height: number; top: number; focusInside?: boolean }
  | { type: "userScroll" }
  | { type: "expire" }

export const idleRoom: RoomState = { segment: null, keyboard: 0, lastKeyboard: 0, pressedTop: null }

export const keyboardHeight = (layoutHeight: number, viewportHeight: number, scale: number) => {
  if (scale !== 1) return 0
  const height = Math.round(layoutHeight - viewportHeight)
  return height > NO_KEYBOARD_PX ? height : 0
}

const opened = (startTop: number): Segment => ({
  startTop,
  scrolled: false,
  sawKeyboard: false,
  expired: false,
  focused: true,
})

const ended = (state: RoomState, segment: Segment) => ({
  state: { ...state, segment: null, pressedTop: null },
  restoreTo: segment.scrolled ? null : segment.startTop,
})

export const stepRoom = (state: RoomState, event: RoomEvent): { state: RoomState; restoreTo: number | null } => {
  const segment = state.segment
  const same = { state, restoreTo: null }

  switch (event.type) {
    case "press":
      return segment ? same : { state: { ...state, pressedTop: event.top }, restoreTo: null }

    case "focusIn":
      if (segment) return { state: { ...state, segment: { ...segment, focused: true } }, restoreTo: null }
      return {
        state: {
          ...state,
          segment: { ...opened(state.pressedTop ?? event.top), sawKeyboard: state.keyboard > 0 },
          pressedTop: null,
        },
        restoreTo: null,
      }

    case "focusOut": {
      if (!segment || event.inside) return same
      const next = { ...segment, focused: false }
      if (!next.sawKeyboard && next.expired) return ended(state, next)
      return { state: { ...state, segment: next }, restoreTo: null }
    }

    case "keyboard": {
      const height = event.height
      const remembered = height > 0 ? { keyboard: height, lastKeyboard: height } : { keyboard: 0 }
      if (!segment) {
        if (height > 0 && event.focusInside) {
          const startTop = state.pressedTop ?? event.top
          return {
            state: { ...state, ...remembered, segment: { ...opened(startTop), sawKeyboard: true }, pressedTop: null },
            restoreTo: null,
          }
        }
        return { state: { ...state, ...remembered }, restoreTo: null }
      }
      if (height > 0) {
        return { state: { ...state, ...remembered, segment: { ...segment, sawKeyboard: true } }, restoreTo: null }
      }
      if (!segment.sawKeyboard) return { state: { ...state, keyboard: 0 }, restoreTo: null }
      return ended({ ...state, keyboard: 0 }, segment)
    }

    case "userScroll":
      if (!segment) return { state: { ...state, pressedTop: null }, restoreTo: null }
      return { state: { ...state, segment: { ...segment, scrolled: true } }, restoreTo: null }

    case "expire": {
      if (!segment || segment.sawKeyboard) return same
      const next = { ...segment, expired: true }
      if (!next.focused) return ended(state, next)
      return { state: { ...state, segment: next }, restoreTo: null }
    }
  }
}

const REVEAL_GAP = 16

export const revealShift = (field: { top: number; bottom: number }, visible: { top: number; bottom: number }) => {
  const covered = field.bottom - (visible.bottom - REVEAL_GAP)
  if (covered <= 0) return 0
  return Math.max(0, Math.min(covered, field.top - (visible.top + REVEAL_GAP)))
}

export const roomHeight = (state: RoomState, layoutHeight: number) => {
  const segment = state.segment
  if (state.keyboard > 0) return state.keyboard
  if (!segment) return 0
  if (segment.sawKeyboard || segment.expired) return 0
  return state.lastKeyboard || Math.round(layoutHeight * PROVISIONAL_SHARE)
}
