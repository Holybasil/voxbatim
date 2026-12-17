"use client"

import { useQuery } from "@tanstack/react-query"

import { useRecordsUnseen } from "@/components/Records/RecordsDot"
import { useMe } from "@/hooks/use-me"
import { reviewDotOf } from "@/lib/review-remaining"
import { localDay, statusQuery } from "@/lib/review-sync"

import NavDot from "./NavDot"

const ReviewDot = ({ className, here }: { className: string; here: boolean }) => {
  const me = useMe()
  const signedIn = me.status === "signed-in"
  const status = useQuery(statusQuery(localDay(new Date()), signedIn))
  const recordsFirst = useRecordsUnseen()
  const dot = reviewDotOf(signedIn ? status.data : null)
  if (!dot) return null
  return <NavDot className={className} ripple={dot === "unstarted" && !here && !recordsFirst}></NavDot>
}

export default ReviewDot
