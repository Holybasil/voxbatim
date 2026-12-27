"use client"

import { Dialog } from "@base-ui/react/dialog"

import { useRef } from "react"

import ExpressionPages, { type ExpressionPagesProps } from "@/components/ExpressionPages"

interface ExpressionDialogProps extends ExpressionPagesProps {
  open: boolean
  onClose: () => void
  onClosed: () => void
  finalFocus: () => boolean
}

const ExpressionDialog = ({ open, onClose, onClosed, finalFocus, ...pages }: ExpressionDialogProps) => {
  const popup = useRef<HTMLDivElement | null>(null)

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) onClose()
      }}
      onOpenChangeComplete={next => {
        if (!next) onClosed()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          forceRender
          className="fixed inset-0 z-modal min-h-dvh bg-scrim/50 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none"
        ></Dialog.Backdrop>
        <Dialog.Popup
          ref={popup}
          initialFocus={popup}
          finalFocus={finalFocus}
          className="fixed inset-0 z-modal flex h-dvh flex-col overflow-hidden bg-panel pt-[env(safe-area-inset-top)] text-fg-soft outline-hidden select-text duration-300 ease-drawer data-ending-style:translate-y-full motion-reduce:transition-none md:inset-auto md:bottom-6 md:left-1/2 md:h-auto md:max-h-[calc(100dvh-3rem)] md:w-[min(72rem,calc(100vw-3rem))] md:-translate-x-1/2 md:rounded-panel md:border md:border-fg/10 md:pt-0 md:data-ending-style:translate-y-8 md:data-ending-style:opacity-0 transition-[translate,opacity] data-starting-style:translate-y-full md:data-starting-style:translate-y-8 md:data-starting-style:opacity-0"
        >
          <ExpressionPages {...pages} open={open} titleAs={Dialog.Title}></ExpressionPages>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default ExpressionDialog
