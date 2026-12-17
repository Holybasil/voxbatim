import clsx from "clsx"

import type { ReactNode } from "react"

import { ChromeScroller } from "@/components/ChromeFrame"

import KeyboardRoom from "./KeyboardRoom"
import PageBar from "./PageBar"

const PageShell = ({
  children,
  title,
  lead,
  tabs,
  meta,
  action,
  filter,
  fill = false,
}: {
  children: ReactNode
  title: string
  lead?: ReactNode
  tabs?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  filter?: ReactNode
  fill?: boolean
}) => (
  <>
    <PageBar lead={lead} tabs={tabs} meta={meta} action={action} filter={filter}></PageBar>
    <ChromeScroller className="chrome-scroller absolute inset-0 overflow-y-auto overscroll-contain px-4 pt-[calc(var(--chrome-top)+var(--content-gap))] pb-[calc(var(--chrome-bottom)+2rem)] scroll-pt-[calc(var(--chrome-top)+var(--content-gap))] md:px-6 tablet:pb-24">
      <h1 className="sr-only">{title}</h1>
      <div className={clsx("mx-auto max-w-page", fill && "flex min-h-full flex-col")}>{children}</div>
      <KeyboardRoom />
    </ChromeScroller>
  </>
)

export default PageShell
