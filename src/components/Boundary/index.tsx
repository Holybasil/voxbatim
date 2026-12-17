"use client"

import { catchError } from "next/error"
import { usePathname } from "next/navigation"

import { type ReactNode, useEffect, useEffectEvent, useId } from "react"

import { Button } from "@/components/ui/button"
import { disarmCrashSwitch } from "@/lib/crash-switch"
import { cn } from "@/lib/utils"
import { checkNetwork, isChunkFailure, useNotices } from "@/stores/notices"

const retryDisarmed = (reset: () => void) => {
  disarmCrashSwitch()
  reset()
}

const useLogged = (error: unknown) => {
  useEffect(() => {
    console.error(error)
    if (isChunkFailure(error)) void checkNetwork()
  }, [error])
}

const InlineFallback = (
  {
    message,
    className,
    onRetry,
    header,
  }: { message: string; className?: string; onRetry?: () => void; header?: ReactNode },
  { error, reset }: { error: unknown; reset: () => void },
) => {
  useLogged(error)
  return (
    <>
      {header}
      <div role="alert" className={cn("flex flex-col items-center justify-center gap-4 px-6 text-center", className)}>
        {!isChunkFailure(error) && <p className="text-meta text-fg-muted">{message}</p>}
        <Button
          onClick={() => {
            disarmCrashSwitch()
            onRetry?.()
            reset()
          }}
        >
          Try again
        </Button>
      </div>
    </>
  )
}

export const InlineBoundary = catchError(InlineFallback)

const NoticeFallback = (
  { message, onCaught, id, retry = true }: { message: string; onCaught?: () => void; id?: string; retry?: boolean },
  { error, reset }: { error: unknown; reset: () => void },
) => {
  const ownId = useId()
  const pieceId = id ?? ownId
  const pathname = usePathname()
  const caught = useEffectEvent(() => onCaught?.())
  useLogged(error)
  useEffect(() => {
    caught()
    useNotices
      .getState()
      .reportBroken({ id: pieceId, pathname, message, retry: retry ? () => retryDisarmed(reset) : null })
  }, [error, pieceId, pathname, message, retry, reset])
  return null
}

export const NoticeBoundary = catchError(NoticeFallback)
