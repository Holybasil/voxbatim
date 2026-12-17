"use client"

import { Popover } from "@base-ui/react/popover"
import { Kanban } from "lucide-react"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useRecordsCalendar, useToday } from "@/lib/records-sync"
import type { Tier } from "@/lib/review-history"

const TIERS: Tier[] = ["shaky", "sticking", "learned"]
const TITLE = "How well you remember"

const Tiers = () => {
  const today = useToday()
  const calendar = useRecordsCalendar(today)
  const tiers = calendar.data?.tiers
  const failed = !tiers && calendar.isError && !calendar.isFetching
  const [open, setOpen] = useState(false)
  if (failed && open) setOpen(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Button
        render={<Popover.Trigger />}
        variant="icon"
        aria-label={TITLE}
        disabled={failed}
        className="ml-auto shrink-0"
      >
        <Kanban aria-hidden="true"></Kanban>
      </Button>
      <Popover.Portal>
        <Popover.Positioner className="z-popup outline-hidden" sideOffset={0} collisionPadding={16} align="end">
          <Popover.Popup className="flex origin-(--transform-origin) flex-col gap-2 rounded-card border border-fg/10 bg-panel p-4 outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
            <Popover.Title className="text-body font-medium text-fg">{TITLE}</Popover.Title>
            <p className="flex items-center gap-4 text-meta whitespace-nowrap text-fg-muted">
              {TIERS.map(tier => (
                <span key={tier}>
                  {tiers ? (
                    <span className="font-num font-medium text-fg">{tiers[tier]}</span>
                  ) : (
                    <Skeleton className="inline-block h-4 w-4 align-middle"></Skeleton>
                  )}{" "}
                  {tier}
                </span>
              ))}
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export default Tiers
