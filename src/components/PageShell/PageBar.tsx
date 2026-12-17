"use client"

import clsx from "clsx"
import { usePathname } from "next/navigation"

import type { ReactNode } from "react"

import BackLink from "@/components/BackLink"
import { ChromeBar } from "@/components/ChromeFrame"
import SearchButton from "@/components/SiteNav/SearchButton"
import { useMe } from "@/hooks/use-me"
import { navFor } from "@/lib/site-nav"

const PageBar = ({
  lead,
  tabs,
  meta,
  action,
  filter,
}: {
  lead?: ReactNode
  tabs?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  filter?: ReactNode
}) => {
  const me = useMe()
  const { phoneBack } = navFor(usePathname(), me.status === "signed-out")
  const controls = Boolean(action || lead || filter)
  const text = Boolean(meta) && !controls

  return (
    <ChromeBar
      edge="top"
      overflow="visible"
      data-chrome-row2={tabs ? "tabs" : filter ? "filter" : controls ? "all" : text ? "text" : "phone"}
      className={clsx(!controls && !text && "tablet:hidden")}
    >
      <div className="px-4 md:px-6">
        <div
          className={clsx(
            "mx-auto flex max-w-page items-center gap-x-2",
            tabs
              ? "flex-wrap"
              : filter
                ? "max-tablet:flex-wrap tablet:h-11"
                : text
                  ? "h-14 md:h-5"
                  : "h-14 tablet:h-11",
          )}
        >
          {phoneBack && (
            <div className="shrink-0 tablet:hidden">
              <BackLink href={phoneBack.href} label={phoneBack.label}></BackLink>
            </div>
          )}
          {lead && <div className="flex h-14 min-w-0 items-center gap-2 tablet:h-11">{lead}</div>}
          {tabs && (
            <div className="flex h-11 min-w-0 items-center max-tablet:order-last max-tablet:basis-full">{tabs}</div>
          )}
          {meta && <div className="ml-auto shrink-0">{meta}</div>}
          {action && (
            <div className={clsx("flex shrink-0 items-center gap-2", tabs ? "tablet:ml-auto" : "ml-auto")}>
              {action}
            </div>
          )}
          {filter && (
            <div className="flex h-11 shrink-0 items-center max-tablet:order-last max-tablet:basis-full tablet:ml-auto">
              {filter}
            </div>
          )}
          <div className="ml-auto flex h-14 shrink-0 items-center tablet:hidden">
            <SearchButton bar="phone"></SearchButton>
          </div>
        </div>
      </div>
    </ChromeBar>
  )
}

export default PageBar
