"use client"

import { useQuery } from "@tanstack/react-query"

import { NoticeBoundary } from "@/components/Boundary"
import NavDot from "@/components/SiteNav/NavDot"
import { useMe } from "@/hooks/use-me"
import { crashSwitch } from "@/lib/crash-switch"
import { bubbleOptions } from "@/lib/mentor-panel-sync"
import { answerUnseen } from "@/lib/records-grid"

import { unseenCount } from "../../../shared/unseen.ts"

const useLatestAnswer = (refetchOnMount: boolean) => {
  const me = useMe()
  const signedIn = me.status === "signed-in"
  const bubble = useQuery({ ...bubbleOptions(signedIn), refetchOnMount })
  return signedIn && bubble.data?.reach === "ok" ? bubble.data.data : null
}

export const useRecordsUnseen = () => {
  const answer = useLatestAnswer(true)
  return answer !== null && unseenCount(answer) > 0
}

export const useUnseenRecord = (today: string) => {
  const answer = useLatestAnswer(false)
  return {
    opens: answer && answerUnseen(answer, today, true),
    unseen: answer && answerUnseen(answer, today),
  }
}

const Entry = ({ className, here }: { className: string; here: boolean }) => {
  crashSwitch("records-dot")
  const unseen = useRecordsUnseen()
  if (!unseen || here) return null
  return (
    <>
      <NavDot className={className} ripple></NavDot>
      <span className="sr-only">, new</span>
    </>
  )
}

const RecordsDot = ({ className, here }: { className: string; here: boolean }) => (
  <NoticeBoundary id="records-dot" message="Records couldn’t load.">
    <Entry className={className} here={here}></Entry>
  </NoticeBoundary>
)

export default RecordsDot
