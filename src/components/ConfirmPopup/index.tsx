"use client"

import { Popover } from "@base-ui/react/popover"
import clsx from "clsx"

import type { ComponentProps } from "react"

import { Button } from "@/components/ui/button"
import { display } from "@/lib/fonts"

export const CONFIRM_POPUP_CLASS =
  "flex w-[min(20rem,calc(100vw-2rem))] origin-(--transform-origin) flex-col gap-4 rounded-card border border-fg/10 bg-panel p-4 text-left text-fg-soft outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0"

type PositionerProps = ComponentProps<typeof Popover.Positioner>
type PopupProps = ComponentProps<typeof Popover.Popup>

interface ConfirmPopupProps {
  title: string
  description: string
  keepLabel: string
  confirmLabel: string
  onConfirm: () => void
  side?: PositionerProps["side"]
  align?: PositionerProps["align"]
  anchor?: PositionerProps["anchor"]
  finalFocus?: PopupProps["finalFocus"]
}

const ConfirmPopup = ({
  title,
  description,
  keepLabel,
  confirmLabel,
  onConfirm,
  side = "top",
  align = "end",
  anchor,
  finalFocus,
}: ConfirmPopupProps) => (
  <Popover.Portal>
    <Popover.Positioner
      className="z-popup outline-hidden"
      side={side}
      align={align}
      sideOffset={8}
      collisionPadding={16}
      anchor={anchor}
    >
      <Popover.Popup finalFocus={finalFocus} className={CONFIRM_POPUP_CLASS}>
        <div className="flex flex-col gap-2">
          <Popover.Title className={clsx(display.className, "text-body")}>{title}</Popover.Title>
          <Popover.Description className="text-meta text-fg-muted">{description}</Popover.Description>
        </div>
        <div className="flex justify-end gap-2">
          <Button render={<Popover.Close></Popover.Close>} variant="text" size="sm">
            {keepLabel}
          </Button>
          <Button render={<Popover.Close></Popover.Close>} variant="danger" size="sm" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </Popover.Popup>
    </Popover.Positioner>
  </Popover.Portal>
)

export default ConfirmPopup
