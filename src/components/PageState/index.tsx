import type { ReactNode } from "react"

import { CENTERED_STATE } from "@/components/CenteredState"
import { MentorIcon } from "@/components/ui/mentor-icon"
import type { Voice } from "@/lib/warm-copy"

const IN_FLOW = "flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center"

interface Props {
  voice: Voice
  line: string
  sub?: ReactNode
  children?: ReactNode
}

export const PageStateContent = ({ voice, line, sub, children }: Props) => (
  <>
    {voice === "mentor" && <MentorIcon className="size-8 text-fg"></MentorIcon>}
    <p className="max-w-prose text-heading font-normal text-fg">{line}</p>
    {sub && <p className="max-w-prose text-meta text-fg-muted">{sub}</p>}
    {children}
  </>
)

const PageState = ({ placement = "page", ...props }: Props & { placement?: "page" | "in-flow" }) => (
  <div className={placement === "page" ? CENTERED_STATE : IN_FLOW}>
    <PageStateContent {...props}></PageStateContent>
  </div>
)

export default PageState
