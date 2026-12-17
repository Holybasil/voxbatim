"use client"

import { Menu } from "@base-ui/react/menu"
import { Target } from "lucide-react"

import { useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { MoreDots } from "@/components/ui/more-dots"

import GoalPopover from "./GoalPopover"

const PanelMenu = ({ goal }: { goal: string }) => {
  const trigger = useRef<HTMLButtonElement>(null)
  const [goalOpen, setGoalOpen] = useState(false)
  const [from, setFrom] = useState<{ width: number; height: number } | null>(null)
  return (
    <>
      <Menu.Root>
        <Button
          ref={trigger}
          render={<Menu.Trigger></Menu.Trigger>}
          variant="icon"
          className="shrink-0"
          aria-label="More"
        >
          <MoreDots></MoreDots>
        </Button>
        <Menu.Portal>
          <Menu.Positioner
            data-mentor-panel-popup=""
            className="z-popup outline-hidden"
            side="bottom"
            sideOffset={4}
            align="end"
          >
            <Menu.Popup className="origin-(--transform-origin) rounded-card border border-fg/10 bg-page py-1 text-fg-soft outline-hidden transition-[scale,opacity] duration-100 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
              <Menu.Item
                onClick={event => {
                  const menu = event.currentTarget.closest('[role="menu"]')?.getBoundingClientRect()
                  setFrom(menu ? { width: menu.width, height: menu.height } : null)
                  setGoalOpen(true)
                }}
                className="flex h-11 cursor-default items-center gap-3 px-4 text-meta outline-hidden select-none data-highlighted:bg-fg/10"
              >
                <Target className="size-4 shrink-0" aria-hidden="true" />
                Your goal
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <GoalPopover goal={goal} open={goalOpen} onOpenChange={setGoalOpen} anchor={trigger} from={from}></GoalPopover>
    </>
  )
}

export default PanelMenu
