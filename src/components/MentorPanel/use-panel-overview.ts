"use client"

import { useMemo } from "react"

import { useOverview } from "@/lib/mentor-panel-sync"
import { localDay } from "@/lib/review-sync"
import { useMentorPanel } from "@/stores/mentor-panel"

export const usePanelOverview = () => {
  const open = useMentorPanel(state => state.open)
  const openedAt = useMentorPanel(state => state.openedAt)
  const day = useMemo(() => localDay(new Date(openedAt)), [openedAt])
  return useOverview(day, open && openedAt > 0)
}
