"use client"

import { usePathname } from "next/navigation"

import { type MouseEvent, useState } from "react"

import { useMe } from "@/hooks/use-me"
import { type TabId, navFor } from "@/lib/site-nav"

const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

export const useActiveTab = (kind: "tab" | "phoneTab") => {
  const pathname = usePathname()
  const place = navFor(pathname, useMe().status === "signed-out")
  const [pending, setPending] = useState<TabId | null>(null)
  const [seen, setSeen] = useState(pathname)
  if (seen !== pathname) {
    setSeen(pathname)
    setPending(null)
  }
  const active = pending ?? place[kind]

  const press = (tab: TabId) => (event: MouseEvent) => {
    if (isPlainClick(event)) setPending(tab)
  }

  return { place, active, current: place[kind], press }
}
