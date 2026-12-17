"use client"

import { Menu } from "@base-ui/react/menu"
import type { LucideIcon } from "lucide-react"

import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react"

import UndoRing, { UNDO_REMOVAL_MS } from "@/components/UndoRing"

export const MENU_POPUP_CLASS =
  "origin-(--transform-origin) rounded-card border border-fg/10 bg-panel py-1 text-fg-soft outline-hidden transition-[scale,opacity] duration-100 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0"

export const MENU_ITEM_CLASS =
  "flex h-11 min-w-48 cursor-default items-center gap-3 px-4 text-meta outline-hidden select-none data-highlighted:bg-fg/10"

export interface CountdownMenuActions {
  confirmNow: () => void
}

const CountdownMenu = ({
  children,
  header,
  label,
  icon: Icon,
  onConfirm,
  confirmOnLeave = false,
  actionsRef,
  side = "bottom",
  sideOffset = 4,
}: {
  children: ReactNode
  header?: ReactNode
  label: string
  icon: LucideIcon
  onConfirm: () => void
  confirmOnLeave?: boolean
  actionsRef?: Ref<CountdownMenuActions>
  side?: "top" | "bottom"
  sideOffset?: number
}) => {
  const [open, setOpen] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const openNow = useRef(false)
  const due = useRef(false)
  const pending = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const confirmRef = useRef(onConfirm)

  useEffect(() => {
    confirmRef.current = onConfirm
  }, [onConfirm])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const confirm = useCallback(() => {
    if (!pending.current) return
    pending.current = false
    confirmRef.current()
  }, [])

  useImperativeHandle(actionsRef, () => ({ confirmNow: confirm }), [confirm])

  useEffect(() => {
    if (!confirmOnLeave) return
    const hide = () => {
      if (document.visibilityState === "hidden") confirm()
    }
    window.addEventListener("pagehide", confirm)
    document.addEventListener("visibilitychange", hide)
    return () => {
      window.removeEventListener("pagehide", confirm)
      document.removeEventListener("visibilitychange", hide)
      confirm()
    }
  }, [confirmOnLeave, confirm])

  const changeOpen = (next: boolean) => {
    if (next && due.current) return
    openNow.current = next
    setOpen(next)
  }

  const press = () => {
    window.clearTimeout(timer.current)
    if (startedAt !== null) {
      pending.current = false
      setStartedAt(null)
      return
    }
    pending.current = true
    setStartedAt(Date.now())
    timer.current = window.setTimeout(() => {
      setStartedAt(null)
      if (!openNow.current) {
        confirm()
        return
      }
      due.current = true
      changeOpen(false)
    }, UNDO_REMOVAL_MS)
  }

  return (
    <Menu.Root
      open={open}
      onOpenChange={changeOpen}
      onOpenChangeComplete={next => {
        if (next || !due.current) return
        due.current = false
        confirm()
      }}
    >
      {children}
      <Menu.Portal>
        <Menu.Positioner className="z-popup outline-hidden" side={side} sideOffset={sideOffset} align="end">
          <Menu.Popup className={MENU_POPUP_CLASS}>
            <Menu.Group>
              {header && startedAt === null && (
                <Menu.GroupLabel className="flex h-9 items-center gap-1 px-4 text-meta text-fg-soft">
                  {header}
                </Menu.GroupLabel>
              )}
              <Menu.Item
                closeOnClick={false}
                aria-label={startedAt === null ? undefined : "Done — press to undo"}
                className={MENU_ITEM_CLASS}
                onClick={press}
              >
                {startedAt === null ? (
                  <>
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    {label}
                  </>
                ) : (
                  <>
                    <span className="-mx-1 shrink-0">
                      <UndoRing startedAt={startedAt}></UndoRing>
                    </span>
                    Done
                  </>
                )}
              </Menu.Item>
            </Menu.Group>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export default CountdownMenu
