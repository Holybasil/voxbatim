"use client"

import { useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

const EASE_DRAWER = [0.32, 0.72, 0, 1] as const

const ActiveDisc = ({ id }: { id: string }) => {
  const reduced = useReducedMotion()
  return (
    <m.span
      layoutId={id}
      aria-hidden="true"
      className="absolute inset-0 z-under rounded-full bg-scrim/30"
      transition={reduced ? { duration: 0 } : { duration: 0.3, ease: EASE_DRAWER }}
    ></m.span>
  )
}

export default ActiveDisc
