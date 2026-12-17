"use client"

import { useStore } from "zustand"

import { reviewCounter } from "@/lib/review-session"
import { reviewStore } from "@/lib/review-store"

const ReviewCount = () => {
  const session = useStore(reviewStore, state => state.session)
  const counter = session && reviewCounter(session)
  if (!counter) return null
  return (
    <p className="ml-auto flex h-11 shrink-0 items-center font-num text-meta text-fg-muted">
      {counter.onScreen} / {counter.total}
    </p>
  )
}

export default ReviewCount
