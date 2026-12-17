"use client"

import { usePathname } from "next/navigation"

import { useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { crashSwitch } from "@/lib/crash-switch"
import type { FromPractice } from "@/lib/mentor-page-context"
import { useSaveGoal } from "@/lib/mentor-panel-sync"
import { leavePractice, leavePracticeToAsk, leaveShadow, sendInPractice, useAskMentor } from "@/lib/mentor-session-sync"
import { signInHref } from "@/lib/sign-in-href"
import { useMentorPanel } from "@/stores/mentor-panel"
import { useMentorSessions } from "@/stores/mentor-sessions"
import { capturePage, useChatPlace } from "@/stores/page-context"

import AskBox from "./AskBox"
import MainSession from "./MainSession"
import MentorLine from "./MentorLine"
import PanelHeader from "./PanelHeader"
import PanelMenu from "./PanelMenu"
import PracticeSession from "./PracticeSession"
import ShadowPractice from "./ShadowPractice"
import WidenButton from "./WidenButton"
import { usePanelKeyboardUp, useStayAtBottom } from "./use-keyboard-beside-page"
import { usePanelOverview } from "./use-panel-overview"

const SCROLLER = "chrome-scroller min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-6"

const PLACEHOLDERS = { main: "Ask the mentor", practice: "Answer, or ask anything" } as const

const GoalPrompt = () => (
  <MentorLine>
    <p>What are you learning English for? Work, travel, a show you love? I’ll pick expressions that fit.</p>
  </MentorLine>
)

const GoalSaved = () => (
  <MentorLine role="status">
    <p>Got it! I’ll adjust your plan tomorrow.</p>
  </MentorLine>
)

const PanelContent = ({ besidePage }: { besidePage: boolean }) => {
  crashSwitch("mentor")
  const scroller = useRef<HTMLDivElement>(null)
  useStayAtBottom(scroller)
  const pathname = usePathname()
  const { scope } = useChatPlace()
  const view = useMentorPanel(state => state.view)
  const goalSaved = useMentorPanel(state => state.goalSaved)
  const setGoalSaved = useMentorPanel(state => state.setGoalSaved)
  const overview = usePanelOverview()
  const saveGoal = useSaveGoal()

  const askMentor = useAskMentor()
  const keyboardUp = usePanelKeyboardUp()

  useEffect(() => {
    useMentorSessions.getState().clearFollowUps()
    if (useMentorPanel.getState().open) capturePage()
  }, [scope])

  const ask = (text: string) => {
    capturePage()
    askMentor(text)
  }

  const askFromPractice = (redirectId: string, text: string, fromPractice: FromPractice) => {
    capturePage()
    if (askMentor(text, fromPractice)) leavePracticeToAsk(redirectId)
  }

  const answer = overview.data?.reach === "ok" ? overview.data.data : null
  const signedOut = overview.data?.reach === "signed-out"
  const failed = overview.isError && !answer
  const askingForGoal = answer !== null && answer.goal === null && !goalSaved

  const sendGoal = async (text: string) => {
    try {
      await saveGoal.mutateAsync(text)
      setGoalSaved(true)
      return true
    } catch {
      return false
    }
  }

  const onSend =
    answer === null
      ? undefined
      : view.kind === "practice"
        ? sendInPractice
        : askingForGoal
          ? sendGoal
          : (text: string) => askMentor(text)

  return (
    <>
      <PanelHeader
        actions={answer?.goal ? <PanelMenu goal={answer.goal}></PanelMenu> : null}
        onBack={view.kind === "shadow" ? leaveShadow : leavePractice}
      ></PanelHeader>
      {besidePage && <WidenButton></WidenButton>}
      <div ref={scroller} className={SCROLLER}>
        {view.kind === "practice" ? (
          <PracticeSession onAskInChat={askFromPractice}></PracticeSession>
        ) : view.kind === "shadow" ? (
          <ShadowPractice></ShadowPractice>
        ) : signedOut ? (
          <div className="wide:pt-12">
            <MentorLine>
              <p>What you’ve saved lives on the server, so I need you signed in first.</p>
              <Button render={<a href={signInHref(pathname)}></a>} size="sm" className="self-start">
                Sign in
              </Button>
            </MentorLine>
          </div>
        ) : (
          <MainSession
            quickHidden={answer === null || askingForGoal || keyboardUp}
            onAsk={ask}
            tail={`${askingForGoal}:${askingForGoal && saveGoal.isError}:${goalSaved}`}
            top={
              failed && (
                <MentorLine role="alert">
                  <p>I couldn’t read what you’ve saved just now.</p>
                  <Button size="sm" className="self-start" onClick={() => void overview.refetch()}>
                    Try again
                  </Button>
                </MentorLine>
              )
            }
          >
            {askingForGoal && <GoalPrompt></GoalPrompt>}
            {askingForGoal && saveGoal.isError && (
              <MentorLine role="alert">
                <p>Couldn’t save that. Try again.</p>
              </MentorLine>
            )}
            {goalSaved && <GoalSaved></GoalSaved>}
          </MainSession>
        )}
      </div>
      {!signedOut && view.kind !== "shadow" && (
        <AskBox
          placeholder={view.kind === "main" && askingForGoal ? "Your goal, in a few words" : PLACEHOLDERS[view.kind]}
          onSend={onSend}
          onStartTyping={capturePage}
          besidePage={besidePage}
        ></AskBox>
      )}
    </>
  )
}

export default PanelContent
