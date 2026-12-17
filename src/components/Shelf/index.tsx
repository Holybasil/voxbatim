"use client"

import clsx from "clsx"
import { ChevronRight } from "lucide-react"
import * as m from "motion/react-m"
import Link from "next/link"

import type { ReactNode } from "react"

import { display } from "@/lib/fonts"
import { cn } from "@/lib/utils"

/**
 * One horizontal band on the home page: a heading that opens the full list, and a row that scrolls.
 *
 * **The heading is the link.** It replaced a separate right-aligned `All episodes ›`, which was a
 * second control saying the same thing as the chevron and competing with the heading for the eye. A
 * chevron after a section title is the established way to say "open this" and costs one glyph.
 *
 * The cost is that the link's accessible name is now the section name — "Episodes" pointing at
 * every episode, filtered or not. `aria-label` cannot fix it: an accessible name that does not contain the
 * visible text breaks WCAG 2.5.3. Taken knowingly, because the chevron carries the affordance and
 * "open this section" is what a reader is actually doing. `Channels ›` → `/channels` has no such gap.
 *
 * **Where there is a link it is always rendered, even when the shelf already shows everything there
 * is.** The destination is not "the same items again", it is the page that can filter them.
 *
 * **`href` is optional, and omitting it drops the chevron with it.** A chevron promises that pressing
 * this opens something; a heading that is not a link must not make that promise.
 *
 * **No `tabIndex` on the scroller.** Every child is a link, so focus moving into an item off the
 * right edge scrolls the container on its own; adding one would put an empty stop in the tab order
 * for no gain.
 */
const Shelf = ({
  title,
  href,
  className,
  rowClassName,
  action,
  scrollable = false,
  children,
}: {
  title: string
  href?: string
  className?: string
  rowClassName?: string
  action?: ReactNode
  scrollable?: boolean
  children: ReactNode
}) => (
  <section className={className}>
    <div className="mb-4 flex flex-wrap items-baseline gap-x-2">
      <h2 className={clsx(display.className, "text-heading")}>
        {href ? (
          <Link href={href} className="inline-flex items-center gap-1 transition-colors hover:text-fg">
            {title}
            <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
          </Link>
        ) : (
          title
        )}
      </h2>
      {action}
    </div>

    <m.div
      layoutScroll
      className={cn(
        "no-scrollbar -mx-4 -mt-2 flex gap-4 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 py-2 md:-mx-1 md:px-1",
        scrollable ? "snap-x snap-mandatory scroll-px-4 *:snap-start md:scroll-px-1" : "md:overflow-x-hidden",
        rowClassName,
      )}
    >
      {children}
    </m.div>
  </section>
)

export default Shelf
