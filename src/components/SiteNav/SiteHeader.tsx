"use client"

import { clsx } from "clsx"
import { usePathname } from "next/navigation"

import BackLink from "@/components/BackLink"
import { ChromeBar } from "@/components/ChromeFrame"
import { useMe } from "@/hooks/use-me"
import { crashSwitch } from "@/lib/crash-switch"
import { navFor } from "@/lib/site-nav"

import SearchButton from "./SearchButton"
import TabPill from "./TabPill"

const SiteHeader = () => {
  crashSwitch("site")
  const { wideBack } = navFor(usePathname(), useMe().status === "signed-out")

  return (
    <ChromeBar edge="top" overflow="visible" className="max-tablet:hidden">
      <div className="relative flex h-14 items-center px-4 md:px-6">
        {wideBack && <BackLink href={wideBack.href} label={wideBack.label}></BackLink>}
        <div
          data-tab-slot=""
          className={clsx(
            "absolute top-1/2 left-1/2 -translate-1/2 wide:mentor-open:mentor-wide:static wide:mentor-open:mentor-wide:translate-none",
            wideBack && "wide:mentor-open:mentor-wide:ml-2",
          )}
        >
          <TabPill></TabPill>
        </div>
        <div className="ml-auto">
          <SearchButton bar="wide"></SearchButton>
        </div>
      </div>
    </ChromeBar>
  )
}

export default SiteHeader
