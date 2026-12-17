import type { MeState } from "./me"

export interface NudgeState {
  status: MeState["status"]
  dismissed: boolean
  shownThisVisit: boolean
  searchOpen: boolean
  visible: boolean
}

export const shouldNudge = ({ status, dismissed, shownThisVisit, searchOpen, visible }: NudgeState) =>
  status === "signed-out" && !dismissed && !shownThisVisit && !searchOpen && visible

const DISMISSED_KEY = "voxbatim:sign-in-nudge"

export const nudgeDismissed = () => {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) !== null
  } catch {
    return false
  }
}

export const dismissNudge = () => {
  try {
    window.localStorage.setItem(DISMISSED_KEY, "1")
  } catch {}
}
