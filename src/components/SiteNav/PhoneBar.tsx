"use client"

import clsx from "clsx"
import { BrainCircuit, History, House, ListChecks, type LucideIcon } from "lucide-react"
import Link from "next/link"

import { useRef } from "react"

import { ChromeBar, useChromeReveal } from "@/components/ChromeFrame"
import RecordsDot from "@/components/Records/RecordsDot"
import { useMe } from "@/hooks/use-me"
import { PHONE_TABS, TABS, type TabId } from "@/lib/site-nav"
import { useSiteSearch } from "@/stores/site-search"

import ActiveDisc from "./ActiveDisc"
import ReviewDot from "./ReviewDot"
import { useActiveTab } from "./use-active-tab"
import { useKeyboardOpen } from "./use-keyboard-open"

const ICONS: Partial<Record<TabId, LucideIcon>> = {
  home: House,
  notes: ListChecks,
  review: BrainCircuit,
  records: History,
}

const ITEM =
  "relative flex min-w-0 flex-1 flex-col items-center justify-center rounded-full text-label font-medium text-fg outline-hidden transition-opacity duration-150 in-data-chrome-hidden:invisible in-data-chrome-hidden:opacity-0 in-data-chrome-hidden:transition-[opacity,visibility]"

const PhoneBar = () => {
  const { active, current, press } = useActiveTab("phoneTab")
  const reveal = useChromeReveal()
  const keyboard = useKeyboardOpen()
  const searching = useSiteSearch(state => state.open)
  const Mini = current ? (ICONS[current] ?? House) : House
  const nav = useRef<HTMLElement | null>(null)
  const me = useMe()
  const mentorSlot = me.status === "signed-in"

  const expand = () => {
    reveal()
    requestAnimationFrame(() => {
      const target = nav.current?.querySelector<HTMLElement>("[aria-current]") ?? nav.current?.querySelector("a")
      target?.focus({ preventScroll: true })
    })
  }

  if (me.status === "signed-out") return null

  return (
    <ChromeBar
      edge="bottom"
      overflow="visible"
      data-site-bar=""
      className={clsx(
        "absolute inset-x-0 bottom-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] tablet:hidden",
        (keyboard || searching) && "pointer-events-none opacity-0",
      )}
    >
      <div className="flex items-center gap-3">
        <div className="relative max-w-full min-w-0 flex-1 transition-[max-width] duration-300 ease-drawer motion-reduce:transition-none in-data-chrome-hidden:max-w-14">
          <nav ref={nav} aria-label="Main" className="glass isolate flex h-14 overflow-hidden rounded-full p-1">
            {PHONE_TABS.map(id => {
              const tab = TABS.find(item => item.id === id)
              const Icon = ICONS[id]
              if (!tab || !Icon) return null
              return (
                <Link
                  key={id}
                  href={tab.href}
                  replace={id === "records" && current === "records"}
                  onClick={press(id)}
                  aria-current={current === id ? "page" : undefined}
                  className={ITEM}
                >
                  {active === id && <ActiveDisc id="phone-bar-active"></ActiveDisc>}
                  <span className="relative flex">
                    <Icon aria-hidden="true" className="size-5"></Icon>
                    {id === "review" && <ReviewDot className="-top-0.5 -right-1" here={current === id}></ReviewDot>}
                    {id === "records" && <RecordsDot className="-top-0.5 -right-1" here={current === id}></RecordsDot>}
                  </span>
                  {tab.label}
                </Link>
              )
            })}
          </nav>
          <button
            type="button"
            aria-label="Show tabs"
            onFocus={expand}
            onClick={expand}
            className="invisible absolute inset-y-0 left-0 grid w-14 place-items-center text-fg opacity-0 outline-hidden transition-[opacity,visibility] duration-200 in-data-chrome-hidden:visible in-data-chrome-hidden:opacity-100 in-data-chrome-hidden:transition-opacity"
          >
            <Mini aria-hidden="true" className="size-5"></Mini>
          </button>
        </div>
        {mentorSlot && <div aria-hidden="true" className="size-14 shrink-0"></div>}
      </div>
    </ChromeBar>
  )
}

export default PhoneBar
