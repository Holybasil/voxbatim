"use client"

import { Dialog } from "@base-ui/react/dialog"
import { X } from "lucide-react"
import { usePathname } from "next/navigation"

import { type KeyboardEvent, useEffect, useRef } from "react"

import { lazyPiece } from "@/components/Boundary/lazy-piece"
import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { useMe } from "@/hooks/use-me"
import { useMediaQuery } from "@/hooks/use-media-query"
import { afterLoadWhenIdle } from "@/lib/idle"
import { useMentorPanel } from "@/stores/mentor-panel"
import { usePageContext } from "@/stores/page-context"

import Launcher, { focusLauncher } from "./Launcher"
import { usePanelAboveKeyboard } from "./use-keyboard-beside-page"

const { Piece: LazyPanelContent, warm: warmPanel } = lazyPiece(() => import("./PanelContent"))

const MD_QUERY = "(min-width: 48rem)"

const FallbackHeader = () => {
  const setOpen = useMentorPanel(state => state.setOpen)
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 pr-2 pl-4">
      <MentorIcon className="text-fg"></MentorIcon>
      <span className="flex-1"></span>
      <Button
        variant="icon"
        aria-label="Close mentor"
        onClick={() => {
          setOpen(false)
          focusLauncher()
        }}
      >
        <X aria-hidden="true"></X>
      </Button>
    </header>
  )
}

const PanelBody = ({ besidePage }: { besidePage: boolean }) => (
  <LazyPanelContent
    besidePage={besidePage}
    message="Mentor couldn’t load."
    className="min-h-0 flex-1"
    header={<FallbackHeader></FallbackHeader>}
  ></LazyPanelContent>
)

const hasOpenPopupInside = (element: HTMLElement) =>
  element.querySelector('[aria-expanded="true"]') !== null ||
  document.querySelector("[data-mentor-panel-popup]") !== null

const SidePanel = () => {
  const open = useMentorPanel(state => state.open)
  const setOpen = useMentorPanel(state => state.setOpen)
  const panel = useRef<HTMLElement>(null)
  const keyboard = usePanelAboveKeyboard()

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || !panel.current) return
    if (hasOpenPopupInside(panel.current)) return
    event.preventDefault()
    setOpen(false)
    focusLauncher()
  }

  return (
    <aside
      ref={panel}
      aria-label="Mentor"
      data-mentor-panel=""
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onFocus={keyboard.onFocus}
      onBlur={keyboard.onBlur}
      style={keyboard.style}
      className="invisible fixed top-3 right-3 bottom-3 z-panel flex w-105 translate-x-[calc(100%+1rem)] flex-col overflow-hidden rounded-panel border border-fg/10 bg-panel text-fg-soft outline-hidden max-md:hidden mentor-open:visible mentor-open:translate-x-0 mentor-anim:transition-[translate,visibility,width] mentor-anim:duration-450 mentor-anim:ease-drawer motion-reduce:transition-none wide:inset-y-0 wide:right-0 wide:w-(--mentor-w) wide:rounded-none wide:border-y-0 wide:border-r-0 "
    >
      <PanelBody besidePage></PanelBody>
    </aside>
  )
}

const FullScreenPanel = () => {
  const open = useMentorPanel(state => state.open)
  const setOpen = useMentorPanel(state => state.setOpen)

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Popup
          data-mentor-panel=""
          finalFocus={false}
          onKeyDownCapture={event => {
            if (event.key === "Escape") focusLauncher()
          }}
          onClickCapture={event => {
            if (event.target instanceof Element && event.target.closest("a[href]")) setOpen(false)
          }}
          className="fixed inset-0 z-panel flex h-dvh flex-col overflow-hidden bg-panel pt-[env(safe-area-inset-top)] text-fg-soft outline-hidden transition-[translate] duration-450 ease-drawer data-ending-style:translate-x-full data-starting-style:translate-x-full motion-reduce:transition-none"
        >
          <Dialog.Title className="sr-only">Mentor</Dialog.Title>
          <PanelBody besidePage={false}></PanelBody>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const MentorPanel = () => {
  const md = useMediaQuery(MD_QUERY, true)
  const me = useMe()
  const allowed = me.status === "signed-in"
  const pathname = usePathname()
  useEffect(() => usePageContext.getState().turnPage(), [pathname])
  useEffect(() => {
    if (allowed) return afterLoadWhenIdle(warmPanel)
  }, [allowed])
  if (!allowed) return null
  return (
    <>
      <Launcher></Launcher>
      {md ? <SidePanel></SidePanel> : <FullScreenPanel></FullScreenPanel>}
    </>
  )
}

export default MentorPanel
