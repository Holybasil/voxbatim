import { Button } from "@/components/ui/button"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { type AskTurn, canRetry, showsDots } from "@/lib/ask-phase"
import { FAILED, USED_UP } from "@/lib/mentor-exchange"
import { MENTOR_NOT_SET_UP } from "@/lib/not-set-up"
import { formatClock } from "@/utils"

export const StoppedNote = () => <p className="text-meta text-fg-muted">Stopped</p>

export const UnansweredNote = () => (
  <p className="text-meta text-fg-muted">This question has no saved answer. Ask it again to get one.</p>
)

const AskTail = ({
  turn,
  dotsAtOnce = false,
  leftSince = null,
  elsewhere = false,
  onRetry,
}: {
  turn: AskTurn
  dotsAtOnce?: boolean
  leftSince?: number | null
  elsewhere?: boolean
  onRetry: () => void
}) => {
  if (showsDots(turn) || (dotsAtOnce && turn.phase === "connecting"))
    return (
      <ThinkingDots label={turn.shown === "" ? "The mentor is thinking" : "The mentor is still writing"}></ThinkingDots>
    )
  if (turn.phase === "offline")
    return <p className="text-meta text-fg-muted">The rest will show here when you’re back online.</p>
  if (turn.phase !== "failed") return null
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p className="text-meta text-fg-muted">
        {turn.failure === "not-set-up" ? MENTOR_NOT_SET_UP : turn.failure === "fuse" ? USED_UP : FAILED}
      </p>
      {canRetry(turn) && !elsewhere && (
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={leftSince !== null} onClick={onRetry}>
            Try again
          </Button>
          {leftSince !== null && (
            <p className="text-meta text-fg-muted">
              Asked at <span className="font-num">{formatClock(leftSince)}</span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export default AskTail
