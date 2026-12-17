import { cn } from "@/lib/utils"

const DOT = "transition-transform duration-150 ease-out motion-reduce:transition-none"

const MoreDots = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    aria-hidden="true"
    className={cn("size-5", className)}
  >
    <circle
      cx="5"
      cy="12"
      r="1"
      className={cn(DOT, "in-data-popup-open:translate-x-px in-data-popup-open:translate-y-0.75")}
    ></circle>
    <circle cx="12" cy="12" r="1" className={cn(DOT, "in-data-popup-open:-translate-y-1")}></circle>
    <circle
      cx="19"
      cy="12"
      r="1"
      className={cn(DOT, "in-data-popup-open:-translate-x-px in-data-popup-open:translate-y-0.75")}
    ></circle>
  </svg>
)

export { MoreDots }
