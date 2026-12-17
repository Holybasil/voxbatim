"use client"

import { Maximize2, Minimize2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useMentorPanel } from "@/stores/mentor-panel"

const WidenButton = () => {
  const wide = useMentorPanel(state => state.wide)
  const toggleWide = useMentorPanel(state => state.toggleWide)
  return (
    <Button
      variant="glass"
      size="sm"
      aria-label={wide ? "Narrow the mentor" : "Widen the mentor"}
      onClick={toggleWide}
      className="absolute top-15 left-4 z-float hidden wide:inline-flex"
    >
      {wide ? <Minimize2 aria-hidden="true"></Minimize2> : <Maximize2 aria-hidden="true"></Maximize2>}
    </Button>
  )
}

export default WidenButton
