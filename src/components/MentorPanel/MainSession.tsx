"use client"

import { Children, type ReactNode, useEffect, useEffectEvent } from "react"

import { StoppedNote, UnansweredNote } from "@/components/AskTail"
import MeBubble from "@/components/MeBubble"
import { Button } from "@/components/ui/button"
import { type AskTurn, conversationEnd } from "@/lib/ask-phase"
import { chatAsks, useRetryPlace, useScopedChat } from "@/lib/mentor-session-sync"
import { cn } from "@/lib/utils"
import { useMentorPanel } from "@/stores/mentor-panel"
import { useChatPlace } from "@/stores/page-context"

import { Answer, PendingAsk } from "./Lines"
import MentorLine from "./MentorLine"
import QuickQuestions from "./QuickQuestions"

const MainSession = ({
  turn,
  quickHidden,
  onAsk,
  onEnd,
  onQuickShown,
  top,
  tail,
  children,
}: {
  turn: AskTurn | null
  quickHidden: boolean
  onAsk: (text: string) => void
  onEnd: () => void
  onQuickShown: (row: HTMLElement, cardAnswered: boolean) => void
  top: ReactNode
  tail: string
  children: ReactNode
}) => {
  const open = useMentorPanel(state => state.open)
  const { place, scope } = useChatPlace()
  const chat = useScopedChat(place, scope, open)
  const messages = chat.data ?? []
  const retryPlace = useRetryPlace(scope)
  const { pending: drawn, unanswered, latestUser } = conversationEnd(turn, messages)
  const hasLines = Children.toArray(children).length > 0
  const leadsWithMentor = top
    ? true
    : chat.isError && messages.length === 0
      ? true
      : messages.length > 0
        ? messages[0].role !== "user"
        : drawn === null && hasLines

  const showLines = useEffectEvent(() => {
    if (hasLines) onEnd()
  })
  useEffect(() => showLines(), [tail])

  return (
    <div className={cn("flex min-h-full flex-col justify-between", leadsWithMentor && "wide:pt-12")}>
      <div className="flex flex-col gap-8">
        {top}
        {chat.isError && messages.length === 0 && (
          <MentorLine role="alert">
            <p>I couldn’t load our conversation just now.</p>
            <Button size="sm" className="self-start" onClick={() => void chat.refetch()}>
              Try again
            </Button>
          </MentorLine>
        )}
        {messages.map((message, index) =>
          message.role === "user" ? (
            <MeBubble key={message.id} text={message.text} latest={index === latestUser}></MeBubble>
          ) : (
            <MentorLine key={message.id}>
              <Answer text={message.text} latest={latestUser >= 0 && index === latestUser + 1}></Answer>
              {message.stopped && <StoppedNote></StoppedNote>}
            </MentorLine>
          ),
        )}
        {drawn && <PendingAsk turn={drawn} {...retryPlace} onRetry={() => void chatAsks.retry(scope)}></PendingAsk>}
        {unanswered && <UnansweredNote></UnansweredNote>}
        {children}
      </div>
      <QuickQuestions hidden={quickHidden} onShown={onQuickShown} onAsk={onAsk}></QuickQuestions>
    </div>
  )
}

export default MainSession
