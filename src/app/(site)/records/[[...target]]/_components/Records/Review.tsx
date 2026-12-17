import clsx from "clsx"
import type { LucideIcon } from "lucide-react"

import type { ReactNode } from "react"

import type { ReviewRow } from "@/lib/mentor-overview"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"

export const ReviewSection = ({
  icon: Icon,
  tint,
  title,
  first = false,
  action,
  children,
}: {
  icon: LucideIcon
  tint: string
  title: string
  first?: boolean
  action?: ReactNode
  children?: ReactNode
}) => {
  const heading = (
    <h3 className="flex items-center gap-3 text-heading font-medium text-fg">
      <Icon className={clsx("size-5 shrink-0", tint)} aria-hidden="true"></Icon>
      {title}
    </h3>
  )
  return (
    <section className={clsx("flex flex-col gap-4", !first && "border-t border-fg/10 pt-6")}>
      {action ? (
        <div className="flex items-center gap-3">
          {heading}
          {action}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  )
}

export const ReviewLine = ({ row, aside }: { row: ReviewRow; aside?: ReactNode }) => (
  <div className="flex items-start gap-3">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {(row.title ?? row.label) && <p className="text-body font-medium text-fg">{row.title ?? row.label}</p>}
      {row.title && row.label && <p className="text-label font-medium text-fg-soft">{row.label}</p>}
      <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
        {row.zh}
      </p>
    </div>
    {aside}
  </div>
)

export const ReviewRows = ({ rows }: { rows: readonly ReviewRow[] }) =>
  rows.length > 0 && (
    <ul className="flex flex-col gap-4">
      {rows.map((row, index) => (
        <li key={`${row.title ?? ""}-${index}`}>
          <ReviewLine row={row}></ReviewLine>
        </li>
      ))}
    </ul>
  )

export const Said = ({ text }: { text: string }) => (
  <p lang={LEARNER_LANGUAGE} className="text-body text-fg">
    {text}
  </p>
)

export const NotWritten = () => <p className="text-meta text-fg-muted">Not written this week.</p>
