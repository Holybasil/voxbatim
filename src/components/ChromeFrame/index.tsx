"use client"

import { useDebouncer } from "@tanstack/react-pacer"
import clsx from "clsx"

import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { SCROLL_ENTRY, readEntry, writeEntry } from "@/lib/entry-state"
import { cn } from "@/lib/utils"

import { useHideOnScroll } from "./use-hide-on-scroll"

type Edge = "top" | "bottom"

const REVEAL_WITHIN_MIN = 56
const SCROLL_SAVE_MS = 300
const RESTORE_WITHIN_MS = 1000
const INPUT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const
const LEAVING = "a[href], [data-mentor-launcher-area] button"

export interface ChromeInsets {
  top: number
  bottom: number
}

interface ChromeControls {
  register: (edge: Edge, element: HTMLElement) => () => void
  registerScroller: (element: HTMLElement) => () => void
  reveal: () => void
}

const ControlsContext = createContext<ChromeControls | null>(null)
const InsetsContext = createContext<ChromeInsets>({ top: 0, bottom: 0 })

export const useChromeInsets = () => useContext(InsetsContext)
export const useChromeReveal = () => useContext(ControlsContext)?.reveal ?? (() => {})

const offsetWithin = (element: HTMLElement, frame: HTMLElement) => {
  let top = 0
  let node: HTMLElement | null = element
  while (node && node !== frame) {
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return node === frame ? top : null
}

export const ChromeFrame = ({
  children,
  className,
  initial,
  hideOnScroll = false,
  bottomBlur = true,
}: {
  children: ReactNode
  className?: string
  initial?: ChromeInsets
  hideOnScroll?: boolean
  bottomBlur?: boolean
}) => {
  const frame = useRef<HTMLDivElement | null>(null)
  const bars = useRef(new Map<HTMLElement, Edge>())
  const observer = useRef<ResizeObserver | null>(null)
  const [insets, setInsets] = useState<ChromeInsets | null>(initial ?? null)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [gutter, setGutter] = useState(0)
  const { hidden, reveal } = useHideOnScroll(
    hideOnScroll ? scroller : null,
    Math.max(insets?.top ?? 0, REVEAL_WITHIN_MIN),
  )

  const measure = useCallback(() => {
    const box = frame.current
    if (!box) return
    let top = 0
    let bottom = 0
    for (const [element, edge] of bars.current) {
      if (element.offsetParent === null) continue
      const offset = offsetWithin(element, box)
      if (offset === null) continue
      if (edge === "top") top = Math.max(top, offset + element.offsetHeight)
      else bottom = Math.max(bottom, box.clientHeight - offset)
    }
    setInsets(current => (current?.top === top && current?.bottom === bottom ? current : { top, bottom }))
  }, [])

  const watch = useCallback(() => {
    if (!observer.current) {
      observer.current = new ResizeObserver(measure)
      if (frame.current) observer.current.observe(frame.current)
    }
    return observer.current
  }, [measure])

  const register = useCallback(
    (edge: Edge, element: HTMLElement) => {
      bars.current.set(element, edge)
      watch().observe(element)
      measure()
      return () => {
        bars.current.delete(element)
        observer.current?.unobserve(element)
        measure()
      }
    },
    [measure, watch],
  )

  const registerScroller = useCallback((element: HTMLElement) => {
    setScroller(element)
    return () => setScroller(current => (current === element ? null : current))
  }, [])

  useLayoutEffect(
    () => () => {
      observer.current?.disconnect()
      observer.current = null
    },
    [],
  )

  useLayoutEffect(() => {
    if (!scroller) return
    const read = () => setGutter(scroller.offsetWidth - scroller.clientWidth)
    read()
    const watcher = new ResizeObserver(read)
    watcher.observe(scroller)
    return () => watcher.disconnect()
  }, [scroller])

  const bottomInset = insets?.bottom ?? 0
  useLayoutEffect(() => {
    const root = document.documentElement.style
    root.setProperty("--chrome-bottom", `${bottomInset}px`)
    root.setProperty("--chrome-gutter", `${gutter}px`)
    return () => {
      root.removeProperty("--chrome-bottom")
      root.removeProperty("--chrome-gutter")
    }
  }, [bottomInset, gutter])

  const controls = useMemo(() => ({ register, registerScroller, reveal }), [register, registerScroller, reveal])
  const style = {
    ...(insets && { "--chrome-top": `${insets.top}px`, "--chrome-bottom": `${insets.bottom}px` }),
    ...(scroller && { "--chrome-gutter": `${gutter}px` }),
  } as CSSProperties

  return (
    <ControlsContext value={controls}>
      <InsetsContext value={insets ?? { top: 0, bottom: 0 }}>
        <div
          ref={frame}
          style={style}
          data-chrome-hidden={hidden || undefined}
          className={clsx(
            className,
            (insets === null || insets.top > 0) &&
              "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:z-edge before:h-[calc(var(--chrome-top)+var(--content-gap,2rem))] before:bg-page/70 before:backdrop-blur-md before:mask-b-from-(--chrome-top) before:transition-transform before:duration-300 before:ease-drawer data-chrome-hidden:before:-translate-y-full motion-reduce:before:transition-none",
            bottomBlur &&
              insets !== null &&
              insets.bottom > 0 &&
              "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:z-edge after:h-[calc(var(--chrome-bottom)+2rem)] after:bg-page/40 after:backdrop-blur-md after:mask-t-from-(--chrome-bottom)",
          )}
        >
          {children}
        </div>
      </InsetsContext>
    </ControlsContext>
  )
}

export const ChromeBar = ({
  edge,
  className,
  children,
  overflow = "gutter",
  ...data
}: {
  edge: Edge
  className?: string
  children?: ReactNode
  overflow?: "gutter" | "visible"
  [data: `data-${string}`]: string | undefined
}) => {
  const controls = useContext(ControlsContext)
  const ref = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    if (!controls || !ref.current) return
    return controls.register(edge, ref.current)
  }, [controls, edge])

  return (
    <div
      ref={ref}
      {...data}
      onFocus={controls?.reveal}
      className={cn(
        "relative z-bar shrink-0",
        overflow === "gutter" ? "chrome-gutter" : "pr-(--chrome-gutter)",
        edge === "top" &&
          "transition-transform duration-300 ease-drawer motion-reduce:transition-none in-data-chrome-hidden:-translate-y-(--chrome-top)",
        className,
      )}
    >
      {children}
    </div>
  )
}

const useScrollMemory = (ref: RefObject<HTMLElement | null>) => {
  const save = useCallback(() => {
    const element = ref.current
    if (element) writeEntry(SCROLL_ENTRY, Math.round(element.scrollTop))
  }, [ref])
  const debouncer = useDebouncer(save, { wait: SCROLL_SAVE_MS })

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const scrolled = () => debouncer.maybeExecute()
    const leaving = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(LEAVING)) return
      debouncer.cancel()
      save()
    }
    element.addEventListener("scroll", scrolled, { passive: true })
    document.addEventListener("pointerdown", leaving, true)
    document.addEventListener("click", leaving, true)
    return () => {
      element.removeEventListener("scroll", scrolled)
      document.removeEventListener("pointerdown", leaving, true)
      document.removeEventListener("click", leaving, true)
    }
  }, [ref, save, debouncer])

  useEffect(() => {
    const element = ref.current
    const saved = readEntry(SCROLL_ENTRY)
    if (!element || typeof saved !== "number" || saved <= 0) return
    const until = performance.now() + RESTORE_WITHIN_MS
    let frame = 0
    const stop = () => {
      cancelAnimationFrame(frame)
      frame = 0
      for (const type of INPUT_EVENTS) document.removeEventListener(type, stop, true)
    }
    const apply = () => {
      if (element.scrollHeight - element.clientHeight >= saved && element.scrollTop !== saved) element.scrollTop = saved
      if (performance.now() >= until) stop()
      else frame = requestAnimationFrame(apply)
    }
    for (const type of INPUT_EVENTS) document.addEventListener(type, stop, { capture: true, passive: true })
    apply()
    return stop
  }, [ref])
}

export const ChromeScroller = ({ className, children }: { className?: string; children: ReactNode }) => {
  const controls = useContext(ControlsContext)
  const ref = useRef<HTMLElement | null>(null)
  useScrollMemory(ref)

  useLayoutEffect(() => {
    if (!controls || !ref.current) return
    return controls.registerScroller(ref.current)
  }, [controls])

  return (
    <main ref={ref} className={className}>
      {children}
    </main>
  )
}
