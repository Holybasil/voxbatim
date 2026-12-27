"use client"

import AskTail, { StoppedNote, UnansweredNote } from "@/components/AskTail"
import MeBubble from "@/components/MeBubble"
import { type AskTurn, conversationEnd } from "@/lib/ask-phase"
import type { MentorMessage, PlacedExpression } from "@/lib/sentence-analysis"
import type { UnitDraft } from "@/lib/units-store"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import ExpressionCard, { type CardControls } from "./ExpressionCard"

const MentorChat = ({
  messages,
  turn,
  error,
  onRetry,
  draftFor,
  controls,
}: {
  messages: MentorMessage[]
  turn: AskTurn | null
  error: string | null
  onRetry: () => void
  draftFor: (expression: PlacedExpression) => UnitDraft | null
  controls?: CardControls
}) => {
  const { pending, unanswered, latestUser } = conversationEnd(turn, messages)

  return (
    <div className="flex flex-col gap-8">
      {messages.map((message, index) =>
        message.role === "user" ? (
          <MeBubble key={message.id} text={message.content} latest={index === latestUser}></MeBubble>
        ) : (
          <div key={message.id} className="flex flex-col gap-2">
            {message.content !== "" && (
              <p
                lang={LEARNER_LANGUAGE}
                data-latest-answer={(latestUser >= 0 && index === latestUser + 1) || undefined}
                className="text-body whitespace-pre-line text-fg-soft"
              >
                {message.content}
              </p>
            )}
            {message.stopped && <StoppedNote></StoppedNote>}
            {message.expressions.length > 0 && (
              <ul className="flex flex-col gap-2">
                {message.expressions.map(expression => (
                  <ExpressionCard
                    key={`${expression.surface}-${expression.lemma}`}
                    expression={expression}
                    draftFor={draftFor}
                    source={message.id}
                    controls={controls}
                  ></ExpressionCard>
                ))}
              </ul>
            )}
          </div>
        ),
      )}
      {pending !== null && (
        <>
          {!pending.asked && <MeBubble text={pending.question} latest></MeBubble>}
          <div className="flex flex-col gap-2">
            {pending.shown !== "" && (
              <p lang={LEARNER_LANGUAGE} data-latest-answer className="text-body whitespace-pre-line text-fg-soft">
                {pending.shown}
              </p>
            )}
            <AskTail turn={pending} onRetry={onRetry}></AskTail>
          </div>
        </>
      )}
      {error && <p className="text-meta text-fg-muted">{error}</p>}
      {unanswered && !error && <UnansweredNote></UnansweredNote>}
    </div>
  )
}

export default MentorChat
