import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"

export const Logo = () => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/voxbatim-mark.svg" alt="" width={72} height={72} decoding="async" className="size-18" />
)

const StatusPage = ({ children }: { children: ReactNode }) => (
  <main className="fixed inset-0 flex flex-col items-center justify-center bg-page-gradient bg-page px-4 text-center md:px-6">
    {children}
  </main>
)

export const DownPage = ({ onRetry }: { onRetry: () => void }) => (
  <StatusPage>
    <div className="flex flex-col items-center gap-6">
      <Logo></Logo>
      <h1 className="text-meta text-fg-muted">Sorry, Voxbatim is down. We’re looking into it.</h1>
      <Button size="lg" onClick={onRetry}>
        Try again
      </Button>
    </div>
  </StatusPage>
)

export default StatusPage
