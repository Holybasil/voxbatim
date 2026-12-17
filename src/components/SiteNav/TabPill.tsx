"use client"

import clsx from "clsx"
import Link from "next/link"

import RecordsDot from "@/components/Records/RecordsDot"
import { useMe } from "@/hooks/use-me"
import { tabsFor } from "@/lib/site-nav"
import { useSiteSearch } from "@/stores/site-search"

import ActiveDisc from "./ActiveDisc"
import ReviewDot from "./ReviewDot"
import { useActiveTab } from "./use-active-tab"

const TabPill = () => {
  const { active, current, press } = useActiveTab("tab")
  const searching = useSiteSearch(state => state.open)
  const tabs = tabsFor(useMe().status === "signed-out")

  return (
    <nav
      aria-label="Main"
      className={clsx("glass isolate flex h-11 shrink-0 items-stretch rounded-full p-1", searching && "invisible")}
    >
      {tabs.map(tab => (
        <Link
          key={tab.id}
          href={tab.href}
          replace={tab.id === "records" && current === "records"}
          onClick={press(tab.id)}
          aria-current={current === tab.id ? "page" : undefined}
          className="relative flex items-center rounded-full px-4 text-meta font-medium text-fg outline-hidden focus-visible:ring-2 focus-visible:ring-focus"
        >
          {active === tab.id && <ActiveDisc id="tab-pill-active"></ActiveDisc>}
          {tab.label}
          {tab.id === "records" && <RecordsDot className="top-1.5 right-1.5" here={current === tab.id}></RecordsDot>}
          {tab.id === "review" && <ReviewDot className="top-1.5 right-1.5" here={current === tab.id}></ReviewDot>}
        </Link>
      ))}
    </nav>
  )
}

export default TabPill
