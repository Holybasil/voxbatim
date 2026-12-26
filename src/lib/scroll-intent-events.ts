export const INPUT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const

const KEY_STEP = 40
const DOWN_KEYS = new Set(["PageDown", "ArrowDown", "End"])
const UP_KEYS = new Set(["PageUp", "ArrowUp", "Home"])

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT")

export const listenScrollIntent = (scroller: HTMLElement, onIntent: (delta: number) => void) => {
  let touchY: number | null = null
  let draggingBar = false
  let lastTop = scroller.scrollTop

  const onWheel = (event: WheelEvent) => onIntent(event.deltaY)
  const onTouchStart = (event: TouchEvent) => {
    touchY = event.touches[0]?.clientY ?? null
  }
  const onTouchMove = (event: TouchEvent) => {
    const y = event.touches[0]?.clientY
    if (y === undefined || touchY === null) return
    onIntent(touchY - y)
    touchY = y
  }
  const onPointerDown = (event: PointerEvent) => {
    draggingBar = event.target === scroller && event.offsetX > scroller.clientWidth
  }
  const onPointerUp = () => {
    draggingBar = false
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isTyping(event.target)) return
    const space = event.key === " "
    if (DOWN_KEYS.has(event.key) || (space && !event.shiftKey)) onIntent(KEY_STEP)
    else if (UP_KEYS.has(event.key) || (space && event.shiftKey)) onIntent(-KEY_STEP)
  }
  const onScroll = () => {
    const top = scroller.scrollTop
    if (draggingBar) onIntent(top - lastTop)
    lastTop = top
  }

  scroller.addEventListener("wheel", onWheel, { passive: true })
  scroller.addEventListener("touchstart", onTouchStart, { passive: true })
  scroller.addEventListener("touchmove", onTouchMove, { passive: true })
  scroller.addEventListener("pointerdown", onPointerDown)
  scroller.addEventListener("scroll", onScroll, { passive: true })
  window.addEventListener("pointerup", onPointerUp)
  document.addEventListener("keydown", onKeyDown)
  return () => {
    scroller.removeEventListener("wheel", onWheel)
    scroller.removeEventListener("touchstart", onTouchStart)
    scroller.removeEventListener("touchmove", onTouchMove)
    scroller.removeEventListener("pointerdown", onPointerDown)
    scroller.removeEventListener("scroll", onScroll)
    window.removeEventListener("pointerup", onPointerUp)
    document.removeEventListener("keydown", onKeyDown)
  }
}
