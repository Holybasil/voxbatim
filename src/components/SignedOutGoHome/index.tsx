"use client"

import { usePathname, useRouter } from "next/navigation"

import { useEffect } from "react"

import { useMe } from "@/hooks/use-me"
import { navFor, tabsFor } from "@/lib/site-nav"

const SignedOutGoHome = () => {
  const signedOut = useMe().status === "signed-out"
  const pathname = usePathname()
  const tab = navFor(pathname, true).tab
  const hidden = signedOut && tab !== null && !tabsFor(true).some(item => item.id === tab)
  const router = useRouter()

  useEffect(() => {
    if (hidden) router.replace("/")
  }, [hidden, router])

  return null
}

export default SignedOutGoHome
