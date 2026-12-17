"use client"

import Link from "next/link"

import { useMemo } from "react"

import { Button } from "@/components/ui/button"
import { useOverview } from "@/lib/mentor-panel-sync"
import { startPracticeFromRecords } from "@/lib/mentor-session-sync"
import { localDay } from "@/lib/review-sync"

const Practise = () => {
  const day = useMemo(() => localDay(new Date()), [])
  const overview = useOverview(day, true)
  const week = overview.data?.reach === "ok" ? overview.data.data.overview : null
  const first = week?.practise.find(row => !row.done)
  if (!week || !first) return null
  return (
    <Button
      onClick={() =>
        startPracticeFromRecords({ overviewId: week.id, period: week.period, rows: week.practise, row: first })
      }
    >
      Practice
    </Button>
  )
}

const NextSteps = ({ mentor }: { mentor: boolean }) => (
  <div className="flex justify-center gap-6">
    {mentor && <Practise></Practise>}
    <Button variant="secondary" render={<Link href="/" />}>
      Go to listen
    </Button>
  </div>
)

export default NextSteps
