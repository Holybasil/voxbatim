"use client"

import { ChevronLeft, X } from "lucide-react"

import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { useMe } from "@/hooks/use-me"
import { greeting } from "@/lib/mentor-scope"
import { useMentorPanel } from "@/stores/mentor-panel"

import { focusLauncher } from "./Launcher"

const PanelHeader = ({ actions, onBack }: { actions: ReactNode; onBack: () => void }) => {
  const view = useMentorPanel(state => state.view)
  const setOpen = useMentorPanel(state => state.setOpen)
  const me = useMe()
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 pr-2 pl-4">
      {view.kind !== "main" && (
        <Button variant="icon" aria-label="Back" className="-ml-3" onClick={onBack}>
          <ChevronLeft aria-hidden="true"></ChevronLeft>
        </Button>
      )}
      <MentorIcon className="text-fg"></MentorIcon>
      <p className="ml-1 min-w-0 flex-1 truncate text-meta text-fg-soft">
        {view.kind !== "main" ? "Practice" : greeting(me.status === "signed-in" ? me.me.name : "")}
      </p>
      {actions}
      <Button
        variant="icon"
        aria-label="Close mentor"
        onClick={() => {
          setOpen(false)
          focusLauncher()
        }}
      >
        <X aria-hidden="true"></X>
      </Button>
    </header>
  )
}

export default PanelHeader
