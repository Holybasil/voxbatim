import type { ReactNode } from "react"

import { MentorIcon } from "@/components/ui/mentor-icon"

const MentorLine = ({ children, role }: { children: ReactNode; role?: "alert" | "status" }) => (
  <div role={role} className="flex items-start gap-2">
    <MentorIcon className="mt-0.5 text-fg"></MentorIcon>
    <div className="flex min-w-0 flex-1 flex-col gap-3 text-body text-fg-soft">{children}</div>
  </div>
)

export default MentorLine
