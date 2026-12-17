import type { Metadata } from "next"
import Link from "next/link"

import StatusPage, { Logo } from "@/components/StatusPage"
import { Button } from "@/components/ui/button"

export const metadata: Metadata = { title: "Page not found" }

const NotFound = () => (
  <StatusPage>
    <div className="flex flex-col items-center gap-6">
      <Logo></Logo>
      <h1 className="text-meta text-fg-muted">This page doesn’t exist.</h1>
      <Button size="lg" render={<Link href="/" />}>
        Go to Home
      </Button>
    </div>
  </StatusPage>
)

export default NotFound
