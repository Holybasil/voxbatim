"use client"

import { Toggle } from "@base-ui/react/toggle"
import { ToggleGroup } from "@base-ui/react/toggle-group"

import { cn } from "@/lib/utils"

const Segmented = <T extends string | number>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T | null
  onChange: (value: T) => void
  className?: string
}) => (
  <ToggleGroup
    aria-label={label}
    value={value === null ? [] : [String(value)]}
    onValueChange={values => {
      const next = options.find(option => values.includes(String(option.value)))
      if (next) onChange(next.value)
    }}
    className={cn("flex shrink-0 items-center gap-1 rounded-full bg-fg/5 p-1", className)}
  >
    {options.map(option => (
      <Toggle
        key={String(option.value)}
        value={String(option.value)}
        className="flex h-8 items-center justify-center rounded-full px-3 text-meta whitespace-nowrap text-fg-muted outline-hidden transition-colors select-none hover:text-fg focus-visible:ring-1 focus-visible:ring-focus data-pressed:font-medium data-pressed:text-fg"
      >
        <span className="grid">
          <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-medium">
            {option.label}
          </span>
          <span className="col-start-1 row-start-1">{option.label}</span>
        </span>
      </Toggle>
    ))}
  </ToggleGroup>
)

export { Segmented }
