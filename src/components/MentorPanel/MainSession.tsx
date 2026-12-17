"use client"

import { Children, type ReactNode, useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { isStored } from "@/lib/mentor-page-context"
import { FAILED, useLastSend, useScopedChat } from "@/lib/mentor-session-sync"
import { cn } from "@/lib/utils"
import { useMentorPanel } from "@/stores/mentor-panel"
import { useChatPlace } from "@/stores/page-context"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import MentorLine from "./MentorLine"
import { MeBubble } from "./PracticeSession"
import QuickQuestions from "./QuickQuestions"

const scrollToEnd = (node: HTMLElement | null, behavior: ScrollBehavior) => {
  const scroller = node?.closest<HTMLElement>(".chrome-scroller")
  scroller?.scrollTo({ top: scroller.scrollHeight, behavior })
}

const MainSession = ({
  quickHidden,
  onAsk,
  top,
  tail,
  children,
}: {
  quickHidden: boolean
  onAsk: (text: string) => void
  top: ReactNode
  tail: string
  children: ReactNode
}) => {
  const open = useMentorPanel(state => state.open)
  const openedAt = useMentorPanel(state => state.openedAt)
  const { place, scope } = useChatPlace()
  const chat = useScopedChat(place, scope, open)
  const last = useLastSend(scope)
  const pending = last?.status === "pending" ? last : null
  const failure = last?.status === "error" ? last : null
  const root = useRef<HTMLDivElement>(null)
  const messages = chat.data ?? []
  const leadsWithMentor = top
    ? true
    : chat.isError && messages.length === 0
      ? true
      : messages.length > 0
        ? messages[0].role !== "user"
        : pending === null && failure === null && Children.toArray(children).length > 0

  useEffect(() => {
    if (openedAt > 0) scrollToEnd(root.current, "instant")
  }, [openedAt])

  useEffect(() => {
    scrollToEnd(root.current, "smooth")
  }, [messages.length, pending, failure, tail, scope])

  return (
    <div ref={root} className={cn("flex min-h-full flex-col justify-between", leadsWithMentor && "wide:pt-12")}>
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
        {messages.map(message =>
          message.role === "user" ? (
            <MeBubble key={message.id} text={message.text}></MeBubble>
          ) : (
            <MentorLine key={message.id}>
              <p lang={LEARNER_LANGUAGE} className="whitespace-pre-line">
                {message.text}
              </p>
            </MentorLine>
          ),
        )}
        {pending !== null && (
          <>
            {!isStored(messages, pending) && <MeBubble text={pending.text}></MeBubble>}
            <MentorLine>
              <ThinkingDots label="The mentor is thinking"></ThinkingDots>
            </MentorLine>
          </>
        )}
        {pending === null && failure && (
          <>
            {!isStored(messages, failure) && <MeBubble text={failure.text}></MeBubble>}
            <MentorLine role={failure.notice ? undefined : "alert"}>
              <p>{failure.notice ?? FAILED}</p>
            </MentorLine>
          </>
        )}
        {children}
      </div>
      <QuickQuestions
        hidden={quickHidden}
        onShown={() => scrollToEnd(root.current, "smooth")}
        onAsk={onAsk}
      ></QuickQuestions>
    </div>
  )
}

export default MainSession
