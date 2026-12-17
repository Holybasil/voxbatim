import { Skeleton } from "@/components/ui/skeleton"

const CARDS = [3, 2]

const SavedSkeleton = () => (
  <div className="flex flex-col gap-4" aria-hidden="true">
    {CARDS.map((lines, card) => (
      <div key={card} className="flex flex-col gap-3 rounded-card bg-scrim/30 p-4">
        {Array.from({ length: lines - 1 }, (_, line) => (
          <Skeleton key={line} className="h-5 w-full"></Skeleton>
        ))}
        <Skeleton className="h-11 w-full"></Skeleton>
      </div>
    ))}
  </div>
)

export default SavedSkeleton
