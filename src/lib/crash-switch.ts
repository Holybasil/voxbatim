let armed = true

export const disarmCrashSwitch = () => {
  armed = false
}

export const crashSwitch = (piece: string) => {
  if (process.env.NODE_ENV === "production") return
  if (typeof window === "undefined" || !armed) return
  if (new URLSearchParams(window.location.search).get("crash") !== piece) return
  throw new Error(`Crash switch: ${piece}`)
}
