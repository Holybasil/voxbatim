import clsx from "clsx"
import { LoaderCircle } from "lucide-react"

import { CENTERED_STATE } from "@/components/CenteredState"

export const PageSpinner = ({ placement = "in-flow" }: { placement?: "page" | "in-flow" }) => (
  <div
    aria-hidden="true"
    className={clsx(
      placement === "page" ? CENTERED_STATE : "flex flex-1 items-center justify-center py-12",
      "text-fg-muted",
    )}
  >
    <LoaderCircle className="size-5 animate-spin" />
  </div>
)
