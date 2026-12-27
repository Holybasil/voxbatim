import { ArrowUp, LoaderCircle, Square } from "lucide-react"

import type { ComponentProps } from "react"

import { Button } from "@/components/ui/button"
import { type AskTurn, canStop, sendButton, showsStop } from "@/lib/ask-phase"

const AskButton = ({
  turn,
  onStop,
  dimmed,
  label,
  ...tap
}: {
  turn: AskTurn | null
  onStop: () => void
  dimmed: boolean
  label: string
} & ComponentProps<typeof Button>) => {
  const stops = showsStop(turn)
  return (
    <Button
      type={stops ? "button" : "submit"}
      variant="icon-solid"
      size="sm"
      className="mb-1 shrink-0"
      aria-label={stops ? "Stop the answer" : label}
      aria-disabled={(stops ? !canStop(turn) : dimmed) || undefined}
      onClick={stops ? onStop : undefined}
      {...tap}
    >
      {sendButton(turn) === "stop" ? (
        <Square className="size-3 fill-current" aria-hidden="true" />
      ) : stops ? (
        <LoaderCircle className="animate-spin" aria-hidden="true" />
      ) : (
        <ArrowUp aria-hidden="true" />
      )}
    </Button>
  )
}

export default AskButton
