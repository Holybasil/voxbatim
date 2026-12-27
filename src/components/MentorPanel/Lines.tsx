import AskTail from "@/components/AskTail"
import MeBubble from "@/components/MeBubble"
import type { AskTurn } from "@/lib/ask-phase"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import MentorLine from "./MentorLine"

export const Answer = ({ text, latest = false }: { text: string; latest?: boolean }) =>
  text !== "" && (
    <p lang={LEARNER_LANGUAGE} data-latest-answer={latest || undefined} className="whitespace-pre-line">
      {text}
    </p>
  )

export const PendingAsk = ({
  turn,
  leftSince,
  elsewhere,
  onRetry,
}: {
  turn: AskTurn & { asked: boolean }
  leftSince?: number | null
  elsewhere?: boolean
  onRetry: () => void
}) => (
  <>
    {!turn.asked && <MeBubble text={turn.question} latest></MeBubble>}
    <MentorLine>
      <Answer text={turn.shown} latest></Answer>
      <AskTail turn={turn} dotsAtOnce leftSince={leftSince} elsewhere={elsewhere} onRetry={onRetry}></AskTail>
    </MentorLine>
  </>
)
