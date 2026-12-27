"use client"

import clsx from "clsx"
import { ChevronUp, type LucideIcon } from "lucide-react"
import { AnimatePresence } from "motion/react"
import * as m from "motion/react-m"

import { type ComponentProps, type ReactNode, useCallback, useState } from "react"

import { EASE_DRAWER, FOLD_SECONDS } from "@/lib/motion"

type FoldCardProps = Omit<ComponentProps<"div">, "title"> & {
  icon: LucideIcon
  disc: string
  title: ReactNode
  hint?: string
  open: boolean
  reduceMotion: boolean
  onToggle: () => void
}

export const useFolds = <Kind,>() => {
  const [folded, setFolded] = useState<ReadonlySet<Kind>>(() => new Set())
  const fold = useCallback(
    (kind: Kind) =>
      setFolded(current => {
        const next = new Set(current)
        if (!next.delete(kind)) next.add(kind)
        return next
      }),
    [],
  )
  return [folded, fold] as const
}

export const CountBadge = ({ count, className }: { count: number; className?: string }) => (
  <span
    className={clsx(
      "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-fg/10 px-1 font-num text-label text-fg-soft",
      className,
    )}
  >
    {count}
  </span>
)

export const FoldTitle = ({ name, open, count }: { name: string; open: boolean; count: number }) => (
  <>
    {name}
    {!open && (
      <span className="text-meta font-normal text-fg-muted">
        {" · "}
        <span className="font-num">{count}</span>
      </span>
    )}
  </>
)

const FoldCard = ({
  icon: Icon,
  disc,
  title,
  hint,
  open,
  reduceMotion,
  onToggle,
  className,
  children,
  ...rest
}: FoldCardProps) => {
  const hidden = reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
  return (
    <div {...rest} className={clsx("flex min-w-0 flex-col rounded-card bg-scrim/30 p-4", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="grid grid-cols-[2.25rem_minmax(0,1fr)_1.25rem] items-center gap-3 pr-2 text-left outline-hidden"
      >
        <span className={clsx("flex size-9 items-center justify-center rounded-full", disc)}>
          <Icon aria-hidden="true" className="size-5"></Icon>
        </span>
        <span>
          <span className="block text-body font-medium text-fg">{title}</span>
          {hint && <span className="block text-label text-fg-muted">{hint}</span>}
        </span>
        <ChevronUp
          aria-hidden="true"
          className={clsx(
            "size-5 text-fg-muted transition-transform duration-250 ease-drawer motion-reduce:transition-none",
            !open && "rotate-180",
          )}
        ></ChevronUp>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            key="body"
            initial={hidden}
            animate={{ height: "auto", opacity: 1 }}
            exit={hidden}
            transition={{ duration: FOLD_SECONDS, ease: EASE_DRAWER }}
            className="overflow-hidden"
          >
            <div className="pt-4">{children}</div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default FoldCard
