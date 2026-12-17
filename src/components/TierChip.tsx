import type { Tier } from "@/lib/review-history"

const TierChip = ({ tier }: { tier: Tier }) => (
  <span className="inline-flex h-5 items-center rounded-full bg-fg/5 px-2 text-label text-fg-soft">{tier}</span>
)

export default TierChip
