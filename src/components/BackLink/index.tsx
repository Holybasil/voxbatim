"use client"

import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"

import type { MouseEvent } from "react"

import { Button } from "@/components/ui/button"

const canGoBack = () => (window as Window & { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack === true

/**
 * The one way back, wherever a page needs one.
 *
 * **`href` has to be explicit whenever the destination is not what `".."` resolves to.** The default
 * is right from `/podcasts/<slug>`, which lands on `/`; it is wrong from
 * `/channels/<slug>`, where `".."` also lands on `/` rather than on the channel list. That was
 * harmless while channels only existed on the home page, and stopped being harmless when they got a
 * page of their own.
 */
const BackLink = ({ href = "..", label = "Back" }: { href?: string; label?: string }) => {
  const router = useRouter()
  const goBack = (event: MouseEvent) => {
    if (!canGoBack()) return
    event.preventDefault()
    router.back()
  }
  return (
    <Button
      render={<Link href={href} replace onClick={goBack} />}
      variant="glass"
      className="shrink-0 in-data-noting:pointer-events-none in-data-noting:opacity-40"
    >
      <ArrowLeft aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </Button>
  )
}

export default BackLink
