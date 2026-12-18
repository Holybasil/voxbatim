"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

const rootClass = "group inline-flex h-8 shrink-0 items-center"
const trackClass =
  "flex h-6 w-11 items-center rounded-full bg-fg/15 transition-colors duration-150 group-data-checked:bg-fg motion-reduce:transition-none"
const thumbClass =
  "flex size-5 translate-x-0.5 items-center justify-center rounded-full bg-fg text-on-fg transition-[translate,background-color,color] duration-150 data-checked:translate-x-5.5 data-checked:bg-on-fg data-checked:text-fg motion-reduce:transition-none"

type SwitchProps = SwitchPrimitive.Root.Props & { children?: ReactNode }

const Switch = ({ className, children, ...props }: SwitchProps) => (
  <SwitchPrimitive.Root
    className={cn(
      rootClass,
      "cursor-pointer outline-hidden data-disabled:pointer-events-none data-disabled:opacity-40",
      className,
    )}
    {...props}
  >
    <span className={trackClass}>
      <SwitchPrimitive.Thumb className={thumbClass}>{children}</SwitchPrimitive.Thumb>
    </span>
  </SwitchPrimitive.Root>
)

type SwitchVisualProps = { checked: boolean; className?: string; children?: ReactNode }

const SwitchVisual = ({ checked, className, children }: SwitchVisualProps) => {
  const state = checked ? "" : undefined
  return (
    <span aria-hidden="true" data-checked={state} className={cn(rootClass, className)}>
      <span className={trackClass}>
        <span data-checked={state} className={thumbClass}>
          {children}
        </span>
      </span>
    </span>
  )
}

export { Switch, SwitchVisual }
