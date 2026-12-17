import { CirclePause, CirclePlay, Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ThinkingDots } from "@/components/ui/thinking-dots"

interface SentencePlayProps {
  sounding: boolean
  loading: boolean
  onPress: () => void
  dots?: boolean
  disabled?: boolean
}

const SentencePlay = ({ sounding, loading, onPress, dots = false, disabled = false }: SentencePlayProps) => (
  <div className="flex h-(--text-caption--line-height) shrink-0 items-center">
    <Button
      variant="icon"
      size="sm"
      className="shrink-0"
      aria-label={sounding ? "Pause this sentence" : "Play this sentence"}
      disabled={disabled}
      onClick={onPress}
    >
      {loading ? (
        dots ? (
          <ThinkingDots label="Loading this sentence" className="text-fg"></ThinkingDots>
        ) : (
          <Loader2 className="size-6 animate-spin"></Loader2>
        )
      ) : sounding ? (
        <CirclePause className="size-6"></CirclePause>
      ) : (
        <CirclePlay className="size-6"></CirclePlay>
      )}
    </Button>
  </div>
)

export default SentencePlay
