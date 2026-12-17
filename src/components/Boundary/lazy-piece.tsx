"use client"

import { type ComponentType, type ReactNode, Suspense, lazy, useState } from "react"

import { useNotices } from "@/stores/notices"

import { InlineBoundary } from "."

const RELOAD_AFTER_FAILURES = 2

export const lazyPiece = <Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) => {
  let failures = 0
  let ready: ComponentType<Props> | null = null

  const keep = () =>
    load().then(loaded => {
      ready = loaded.default
      return loaded
    })

  const fresh = (): ComponentType<Props> =>
    lazy(() =>
      keep().then(
        loaded => {
          failures = 0
          return loaded
        },
        (error: unknown) => {
          if (navigator.onLine) failures += 1
          shared = fresh()
          throw error
        },
      ),
    )

  let shared = fresh()

  const warm = () => {
    void keep().catch(() => {})
  }

  const Piece = ({
    message,
    className,
    header,
    ...props
  }: Props & { message: string; className?: string; header?: ReactNode }) => {
    const [Loaded, setLoaded] = useState(() => ready ?? shared)
    const retry = () => {
      if (failures >= RELOAD_AFTER_FAILURES && navigator.onLine && !useNotices.getState().offline) {
        window.location.reload()
        return
      }
      setLoaded(() => ready ?? shared)
    }
    return (
      <InlineBoundary message={message} className={className} header={header} onRetry={retry}>
        <Suspense fallback={null}>
          <Loaded {...(props as Props)}></Loaded>
        </Suspense>
      </InlineBoundary>
    )
  }

  return { Piece, warm }
}
