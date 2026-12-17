"use client"

import { useEffect } from "react"

import { DownPage } from "@/components/StatusPage"

const RootError = ({ error }: { error: unknown }) => {
  useEffect(() => {
    console.error(error)
  }, [error])
  return <DownPage onRetry={() => window.location.reload()}></DownPage>
}

export default RootError
