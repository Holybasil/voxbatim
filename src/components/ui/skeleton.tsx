import { cn } from "@/lib/utils"

export const Skeleton = ({ className }: { className?: string }) => (
  <span aria-hidden="true" className={cn("block rounded-mark bg-fg/10 motion-safe:animate-pulse", className)} />
)
