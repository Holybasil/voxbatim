const IDLE_TIMEOUT_MS = 2000

export const afterLoadWhenIdle = (task: () => void) => {
  let idle = 0
  const whenIdle = () => {
    idle =
      typeof requestIdleCallback === "function"
        ? requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS })
        : window.setTimeout(task, 0)
  }
  if (document.readyState === "complete") whenIdle()
  else window.addEventListener("load", whenIdle, { once: true })
  return () => {
    window.removeEventListener("load", whenIdle)
    if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle)
    else clearTimeout(idle)
  }
}
