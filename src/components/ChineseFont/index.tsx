"use client"

import { useEffect } from "react"

import { afterLoadWhenIdle } from "@/lib/idle"

import { IS_CHINESE } from "../../../shared/language.ts"

const loadStylesheet = () => import("@/assets/css/chinese-font.css")

const ChineseFont = () => {
  useEffect(() => (IS_CHINESE ? afterLoadWhenIdle(() => void loadStylesheet()) : undefined), [])
  return null
}

export default ChineseFont
