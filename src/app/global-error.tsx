"use client"

import { useEffect } from "react"

import { DownPage } from "@/components/StatusPage"
import { num, sans } from "@/lib/fonts"

import "./globals.css"

const GlobalError = ({ error }: { error: unknown }) => {
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <html lang="en" className={`${sans.variable} ${num.variable}`}>
      <body>
        <DownPage onRetry={() => window.location.reload()}></DownPage>
      </body>
    </html>
  )
}

export default GlobalError
