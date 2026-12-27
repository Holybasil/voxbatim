"use client"

import { type RefObject, useCallback, useLayoutEffect, useRef } from "react"

import { followTop, restTop } from "@/lib/follow-answer"
import { listenScrollIntent } from "@/lib/scroll-intent-events"

const px = (value: string) => Number.parseFloat(value) || 0

export const offsetIn = (scroller: HTMLElement, element: Element | null) =>
  element
    ? element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      scroller.clientTop +
      scroller.scrollTop
    : null

type Placing = "off" | "follow" | "rest"

const placeOnce = (placing: Placing, scroller: HTMLElement, room: HTMLElement) => {
  if (placing === "off") return
  const answer = room.querySelector("[data-latest-answer]")
  const top = (placing === "follow" ? followTop : restTop)({
    scrollTop: scroller.scrollTop,
    maxTop: scroller.scrollHeight - scroller.clientHeight,
    questionTop: offsetIn(scroller, room.querySelector("[data-latest-question]")),
    answerTop: offsetIn(scroller, answer),
    padTop: px(getComputedStyle(room).paddingTop),
    visible: scroller.clientHeight - px(getComputedStyle(scroller).paddingBottom),
    line: answer ? px(getComputedStyle(answer).lineHeight) : 0,
  })
  if (top !== null) scroller.scrollTop = top
}

export const useFollowAnswer = ({
  column,
  conversation,
  wide,
  shown,
  settled,
  asking,
  restAt = null,
  content = "",
}: {
  column: RefObject<HTMLElement | null>
  conversation: RefObject<HTMLElement | null>
  wide: boolean
  shown: boolean
  settled: boolean
  asking: string | null
  restAt?: string | null
  content?: string
}) => {
  const placing = useRef<Placing>("off")
  const stop = useCallback(() => {
    placing.current = "off"
  }, [])
  const isPlaced = useCallback(() => placing.current !== "off", [])
  const place = useRef<(() => void) | null>(null)

  useLayoutEffect(() => {
    const room = conversation.current
    const scroller = wide ? room : column.current
    if (!shown || !room || !scroller) return
    place.current = () => {
      if (settled) placeOnce(placing.current, scroller, room)
    }
    const observer = new ResizeObserver(place.current)
    for (const node of new Set([scroller, room, room.firstElementChild])) if (node) observer.observe(node)
    const stopIntent = listenScrollIntent(scroller, stop)
    scroller.addEventListener("pointerdown", stop)
    return () => {
      observer.disconnect()
      stopIntent()
      scroller.removeEventListener("pointerdown", stop)
      place.current = null
    }
  }, [column, conversation, wide, shown, settled, stop, content])

  useLayoutEffect(() => {
    if (asking !== null) placing.current = "follow"
    place.current?.()
  }, [asking, shown, wide, settled])

  useLayoutEffect(() => {
    if (restAt !== null) placing.current = "rest"
    else if (placing.current === "rest") placing.current = "off"
    place.current?.()
  }, [restAt])

  return { stop, isPlaced }
}
