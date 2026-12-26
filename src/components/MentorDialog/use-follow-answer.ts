"use client"

import { type RefObject, useLayoutEffect, useRef } from "react"

import { followTop } from "@/lib/follow-answer"
import { listenScrollIntent } from "@/lib/scroll-intent-events"

const px = (value: string) => Number.parseFloat(value) || 0

export const offsetIn = (scroller: HTMLElement, element: Element | null) =>
  element
    ? element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      scroller.clientTop +
      scroller.scrollTop
    : null

const followOnce = (scroller: HTMLElement, room: HTMLElement) => {
  const answer = room.querySelector("[data-latest-answer]")
  const top = followTop({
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
}: {
  column: RefObject<HTMLElement | null>
  conversation: RefObject<HTMLElement | null>
  wide: boolean
  shown: boolean
  settled: boolean
  asking: boolean
}) => {
  const following = useRef(false)
  const place = useRef<{ scroller: HTMLElement; room: HTMLElement } | null>(null)

  useLayoutEffect(() => {
    const room = conversation.current
    const scroller = wide ? room : column.current
    if (!shown || !room || !scroller) return
    place.current = { scroller, room }
    const stop = () => {
      following.current = false
    }
    const observer = new ResizeObserver(() => {
      if (following.current && settled) followOnce(scroller, room)
    })
    for (const node of new Set([scroller, room, room.firstElementChild])) if (node) observer.observe(node)
    const stopIntent = listenScrollIntent(scroller, stop)
    scroller.addEventListener("pointerdown", stop)
    return () => {
      observer.disconnect()
      stopIntent()
      scroller.removeEventListener("pointerdown", stop)
      place.current = null
    }
  }, [column, conversation, wide, shown, settled])

  useLayoutEffect(() => {
    if (asking) following.current = true
    if (following.current && settled && place.current) followOnce(place.current.scroller, place.current.room)
  }, [asking, shown, wide, settled])
}
