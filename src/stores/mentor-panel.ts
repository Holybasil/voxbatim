import { create } from "zustand"

import {
  type Dismissed,
  NO_DISMISSED,
  forgetDismissedBubbles,
  onDismissedChange,
  readDismissed,
  storeDismissed,
  withDismissed,
} from "@/lib/bubble-dismissals"
import { localDayKey } from "@/lib/finished-grid"
import { GOAL_BUBBLE } from "@/lib/mentor-overview"

import { capturePage } from "./page-context"

export const MENTOR_ANIMATION_MS = 450

const WIDE_KEY = "voxbatim:mentor-wide"

export type MentorView = { kind: "main" } | { kind: "practice" } | { kind: "shadow" }

interface MentorPanelState {
  open: boolean
  openedAt: number
  view: MentorView
  goalSaved: boolean
  wide: boolean
  dismissedBubbles: Dismissed
  setOpen: (open: boolean) => void
  toggleWide: () => void
  setView: (view: MentorView) => void
  dismissBubble: (id: string) => void
  setGoalSaved: (saved: boolean) => void
}

let settleTimer = 0

const silencePanel = () => {
  for (const audio of document.querySelectorAll<HTMLAudioElement>("[data-mentor-panel] audio")) audio.pause()
}

const readWide = () => {
  try {
    return window.localStorage.getItem(WIDE_KEY) === "1"
  } catch {
    return false
  }
}

const storeWide = (wide: boolean) => {
  try {
    if (wide) window.localStorage.setItem(WIDE_KEY, "1")
    else window.localStorage.removeItem(WIDE_KEY)
  } catch {}
}

const animate = (change: (root: HTMLElement) => void) => {
  const root = document.documentElement
  root.setAttribute("data-mentor-anim", "")
  change(root)
  clearTimeout(settleTimer)
  settleTimer = window.setTimeout(() => root.removeAttribute("data-mentor-anim"), MENTOR_ANIMATION_MS + 50)
}

const writeWide = (root: HTMLElement, wide: boolean) => {
  if (wide) root.setAttribute("data-mentor-wide", "")
  else root.removeAttribute("data-mentor-wide")
}

export const useMentorPanel = create<MentorPanelState>((set, get) => ({
  open: false,
  openedAt: 0,
  view: { kind: "main" },
  goalSaved: false,
  wide: false,
  dismissedBubbles: typeof window === "undefined" ? NO_DISMISSED : readDismissed(),
  setOpen: open => {
    if (open) capturePage()
    const wide = open ? readWide() : get().wide
    if (open) {
      writeWide(document.documentElement, wide)
      void document.documentElement.offsetWidth
    }
    animate(root => {
      if (open) root.dataset.mentor = "open"
      else delete root.dataset.mentor
    })
    if (!open) silencePanel()
    if (open) get().dismissBubble(GOAL_BUBBLE)
    set(open ? { open, wide, openedAt: Date.now() } : { open, goalSaved: false })
  },
  toggleWide: () => {
    const wide = !get().wide
    storeWide(wide)
    animate(root => writeWide(root, wide))
    set({ wide })
  },
  setView: view => set({ view }),
  dismissBubble: id => {
    const dismissedBubbles = withDismissed(readDismissed(), id, localDayKey(new Date()))
    storeDismissed(dismissedBubbles)
    set({ dismissedBubbles })
  },
  setGoalSaved: goalSaved => set({ goalSaved }),
}))

if (typeof window !== "undefined")
  onDismissedChange(() => useMentorPanel.setState({ dismissedBubbles: readDismissed() }))

export const forgetBubbleDismissals = () => {
  forgetDismissedBubbles()
  useMentorPanel.setState({ dismissedBubbles: NO_DISMISSED })
}
