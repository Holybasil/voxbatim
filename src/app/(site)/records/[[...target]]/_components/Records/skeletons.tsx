import { Skeleton } from "@/components/ui/skeleton"
import type { RecordsTab } from "@/lib/records-route"

import SavedSkeleton from "../SavedList/SavedSkeleton"

const ROWS = [0, 1, 2]

const CELLS = [true, true, true, false]

export const CellsSkeleton = () => (
  <div className="grid grid-cols-2 gap-6 md:grid-cols-4" aria-hidden="true">
    {CELLS.map((detail, cell) => (
      <div key={cell} className="flex flex-col gap-1">
        <div className="flex h-(--text-caption--line-height) items-center">
          <Skeleton className="h-5 w-16"></Skeleton>
        </div>
        <Skeleton className="my-1 h-3 w-20"></Skeleton>
        {detail && <Skeleton className="my-1 h-3 w-24"></Skeleton>}
      </div>
    ))}
  </div>
)

export const SummarySkeleton = () => (
  <div className="mx-auto flex w-full max-w-reading flex-col gap-8" aria-hidden="true">
    <CellsSkeleton></CellsSkeleton>
    <div className="flex flex-col gap-2">
      <Skeleton className="h-5 w-full"></Skeleton>
      <Skeleton className="h-5 w-full"></Skeleton>
      <Skeleton className="h-5 w-3/4"></Skeleton>
    </div>
  </div>
)

const ReviewedCardSkeleton = () => (
  <div className="flex flex-col gap-4 rounded-card bg-scrim/30 p-4">
    <div className="flex min-h-11 items-center gap-3">
      <Skeleton className="size-9 shrink-0 rounded-full"></Skeleton>
      <div className="flex flex-col gap-1">
        <Skeleton className="h-5 w-40"></Skeleton>
        <Skeleton className="h-4 w-48"></Skeleton>
      </div>
    </div>
    {ROWS.map(row => (
      <Skeleton key={row} className="h-9 w-32 rounded-full"></Skeleton>
    ))}
  </div>
)

export const ReviewedSkeleton = () => (
  <div className="flex flex-col gap-4" aria-hidden="true">
    <ReviewedCardSkeleton></ReviewedCardSkeleton>
    <ReviewedCardSkeleton></ReviewedCardSkeleton>
  </div>
)

export const TabSkeleton = ({ tab }: { tab: RecordsTab }) =>
  tab === "saved" ? (
    <SavedSkeleton></SavedSkeleton>
  ) : tab === "reviewed" ? (
    <ReviewedSkeleton></ReviewedSkeleton>
  ) : (
    <div className="mx-auto flex w-full max-w-reading flex-col gap-8" aria-hidden="true">
      <CellsSkeleton></CellsSkeleton>
    </div>
  )
