"use client"

import { useState } from "react"

import { ThinkingDots } from "@/components/ui/thinking-dots"
import type { MentorMessage, PlacedExpression } from "@/lib/sentence-analysis"
import type { UnitDraft } from "@/lib/units-store"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import ExpressionCard, { type CardControls } from "./ExpressionCard"

const MentorChat = ({
  messages,
  pendingQuestion,
  pendingAnswer,
  error,
  draftFor,
  controls,
}: {
  messages: MentorMessage[]
  pendingQuestion: string | null
  pendingAnswer: string
  error: string | null
  draftFor: (expression: PlacedExpression) => UnitDraft | null
  controls?: CardControls
}) => {
  const [sent, setSent] = useState({ question: pendingQuestion, count: messages.length })
  if (sent.question !== pendingQuestion) setSent({ question: pendingQuestion, count: messages.length })
  const pending = pendingQuestion !== null && messages.length <= sent.count ? pendingQuestion : null
  const unanswered = messages.at(-1)?.role === "user" && pendingQuestion === null
  const answering = pending !== null && pendingAnswer !== ""
  const latestUser = pending === null ? messages.findLastIndex(message => message.role === "user") : -1

  return (
    <div className="flex flex-col gap-8">
      {messages.map((message, index) =>
        message.role === "user" ? (
          <p
            key={message.id}
            data-latest-question={index === latestUser || undefined}
            className="max-w-[85%] self-end rounded-card bg-fg/10 px-3 py-2 text-body whitespace-pre-line text-fg"
          >
            {message.content}
          </p>
        ) : (
          <div key={message.id} className="flex flex-col gap-2">
            <p
              lang={LEARNER_LANGUAGE}
              data-latest-answer={(latestUser >= 0 && index === latestUser + 1) || undefined}
              className="text-body whitespace-pre-line text-fg-soft"
            >
              {message.content}
            </p>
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
          <p
            data-latest-question
            className="max-w-[85%] self-end rounded-card bg-fg/10 px-3 py-2 text-body whitespace-pre-line text-fg"
          >
            {pending}
          </p>
          {answering ? (
            <div className="flex flex-col gap-2">
              <p lang={LEARNER_LANGUAGE} data-latest-answer className="text-body whitespace-pre-line text-fg-soft">
                {pendingAnswer}
              </p>
              <ThinkingDots label="The mentor is still writing"></ThinkingDots>
            </div>
          ) : (
            <ThinkingDots label="The mentor is thinking"></ThinkingDots>
          )}
        </>
      )}
      {error && <p className="text-meta text-fg-muted">{error}</p>}
      {unanswered && !error && (
        <p className="text-meta text-fg-muted">This question has no saved answer. Ask it again to get one.</p>
      )}
    </div>
  )
}

export default MentorChat
