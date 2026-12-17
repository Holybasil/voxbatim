"use client"

import { NoticeBoundary } from "@/components/Boundary"
import NavDot from "@/components/SiteNav/NavDot"
import { useMe } from "@/hooks/use-me"
import { crashSwitch } from "@/lib/crash-switch"
import { useBubble } from "@/lib/mentor-panel-sync"

import { unseenCount } from "../../../shared/unseen.ts"

export const useRecordsUnseen = () => {
  const me = useMe()
  const signedIn = me.status === "signed-in"
  const bubble = useBubble(signedIn)
  const answer = bubble.data?.reach === "ok" ? bubble.data.data : null
  return signedIn && answer !== null && unseenCount(answer) > 0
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
