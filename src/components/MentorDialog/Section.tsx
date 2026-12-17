import type { ReactNode } from "react"

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <h3 className="text-label font-medium tracking-wide text-fg-muted uppercase">{title}</h3>
    {children}
  </div>
)

export default Section
