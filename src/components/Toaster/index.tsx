"use client"

import { Toast } from "@base-ui/react/toast"
import { X } from "lucide-react"

import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { useNotices } from "@/stores/notices"

/**
 * Renders whatever has been queued through Toast.useToastManager.
 *
 * Must sit inside a Toast.Provider. This project mounts one on the episode page, one on
 * Records' Saved tab, where the mentor dialog raises them, and one in the mentor panel, rather than
 * app-wide: a global provider would put an empty viewport on the home page for nothing.
 *
 * aria-live and the announcement priority come from Base UI. The viewport is a landmark, so a
 * screen-reader user can jump to it with F6 rather than having to catch it before it times out.
 */
const Toaster = () => {
  const { toasts } = Toast.useToastManager()
  const [viewport, setViewport] = useState<HTMLElement | null>(null)

  useEffect(() => {
    if (!viewport) return
    const { setToastsBottom } = useNotices.getState()
    const observer = new ResizeObserver(() => {
      const rect = viewport.getBoundingClientRect()
      setToastsBottom(rect.height > 0 ? rect.bottom : 0)
    })
    observer.observe(viewport)
    return () => {
      observer.disconnect()
      setToastsBottom(0)
    }
  }, [viewport])

  return (
    <Toast.Portal>
      <Toast.Viewport
        ref={setViewport}
        data-toaster=""
        className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 z-toast flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 mentor-anim:transition-[right,width] mentor-anim:duration-450 mentor-anim:ease-drawer md:mentor-open:right-112 md:mentor-open:w-[min(24rem,calc(100vw-29rem))] wide:mentor-open:right-[calc(var(--mentor-w)+--spacing(4))]"
      >
        {toasts.map(toast => (
          <Toast.Root
            key={toast.id}
            toast={toast}
            className="flex items-start gap-3 rounded-card border border-fg/10 bg-panel px-4 py-3 text-meta text-fg transition-all data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:translate-x-4 data-starting-style:translate-x-4"
          >
            <Toast.Content className="flex min-w-0 flex-1 flex-col items-start gap-2 self-center">
              <Toast.Description className="wrap-break-word"></Toast.Description>
              {toast.actionProps && <Toast.Action render={<Button size="sm" />}></Toast.Action>}
            </Toast.Content>
            <Toast.Close
              aria-label="Dismiss"
              className="-mt-1.5 flex size-8 shrink-0 items-center justify-center rounded-full text-fg"
            >
              <X className="size-4"></X>
            </Toast.Close>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  )
}

export default Toaster
