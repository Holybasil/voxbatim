export const SCROLL_ENTRY = "voxScroll"

export const LINK_VISIT_ENTRY = "voxLinkVisit"

const current = (): Record<string, unknown> => {
  try {
    const state: unknown = window.history.state
    return state !== null && typeof state === "object" ? (state as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export const readEntry = (key: string): unknown => current()[key]

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const writeEntry = (key: string, value: unknown) => {
  const state = current()
  if (same(state[key], value)) return
  try {
    window.history.replaceState({ ...state, [key]: value }, "")
  } catch {}
}

const ownKeys = () => Object.fromEntries(Object.entries(current()).filter(([key]) => !key.startsWith("__")))

export const replaceAddress = (url: string, entry: Record<string, unknown> = {}) => {
  try {
    window.history.replaceState({ ...ownKeys(), ...entry }, "", url)
  } catch {}
}
