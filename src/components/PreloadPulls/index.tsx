"use client"

import { preload } from "react-dom"

const PreloadPulls = ({ endpoints }: { endpoints: string[] }) => {
  if (typeof window === "undefined") {
    for (const endpoint of endpoints) preload(endpoint, { as: "fetch", crossOrigin: "anonymous" })
  }
  return null
}

export default PreloadPulls
