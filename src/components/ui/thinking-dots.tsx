import { cn } from "@/lib/utils"

const DOTS = [0, 1, 2]

const ThinkingDots = ({
  label,
  visible = false,
  className,
}: {
  label: string
  visible?: boolean
  className?: string
}) => (
  <span role="status" className={cn("inline-flex h-5 items-center gap-1 text-fg-muted", className)}>
    <span className={visible ? "order-last ml-1 text-meta" : "sr-only"}>{label}</span>
    {DOTS.map(dot => (
      <span
        key={dot}
        aria-hidden="true"
        className="size-1.5 animate-thinking-dot rounded-full bg-current motion-reduce:animate-none"
        style={{ animationDelay: `${dot * 160}ms` }}
      ></span>
    ))}
  </span>
)

export { ThinkingDots }
