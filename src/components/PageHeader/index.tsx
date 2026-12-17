import clsx from "clsx"

import type { ReactNode } from "react"

import BackLink from "@/components/BackLink"
import { display } from "@/lib/fonts"

const PageHeader = ({
  title,
  back,
  leading,
  action,
  size = "title",
}: {
  title: ReactNode
  back?: { href: string; label: string }
  leading?: ReactNode
  action?: ReactNode
  size?: "title" | "body"
}) => (
  <header className="shrink-0 px-4 md:px-6">
    <div className="mx-auto flex h-14 max-w-page items-center gap-3">
      {back && <BackLink href={back.href} label={back.label}></BackLink>}
      {leading}
      <h1 className={clsx(display.className, "min-w-0 truncate", size === "title" ? "text-title" : "text-body")}>
        {title}
      </h1>
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
  </header>
)

export default PageHeader
