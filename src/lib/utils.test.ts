import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { BACKGROUND_IMAGE_TOKENS, COLOR_TOKENS, RADIUS_TOKENS, TEXT_TOKENS, cn } from "./utils"

const themeTokens = (prefix: string) => {
  const css = readFileSync("src/app/globals.css", "utf-8")
  const theme = css.slice(css.indexOf("@theme {"), css.indexOf("}", css.indexOf("@theme {")))
  return [...theme.matchAll(new RegExp(`--${prefix}-([a-z0-9-]+?)(--[a-z-]+)?:`, "g"))]
    .filter(match => !match[2])
    .map(match => match[1])
}

describe("cn", () => {
  it("keeps a size token and a colour token together", () => {
    for (const size of TEXT_TOKENS) {
      expect(cn(`text-${size}`, "text-fg-soft")).toBe(`text-${size} text-fg-soft`)
    }
  })

  it("lets a later token of the same kind win", () => {
    expect(cn("text-fg-soft", "text-fg")).toBe("text-fg")
    expect(cn("text-meta", "text-body")).toBe("text-body")
    expect(cn("text-label", "text-sentence")).toBe("text-sentence")
    expect(cn("bg-page", "bg-panel")).toBe("bg-panel")
    expect(cn("rounded-mark", "rounded-cover")).toBe("rounded-cover")
    expect(cn("rounded-full", "rounded-card")).toBe("rounded-card")
  })

  it("treats the page gradient as an image, not a colour", () => {
    expect(cn("bg-page-gradient", "bg-page")).toBe("bg-page-gradient bg-page")
  })
})

describe("tokens registered with tailwind-merge", () => {
  it("match the @theme block exactly", () => {
    expect([...TEXT_TOKENS].sort()).toEqual(themeTokens("text").sort())
    expect([...COLOR_TOKENS].sort()).toEqual(themeTokens("color").sort())
    expect([...BACKGROUND_IMAGE_TOKENS].sort()).toEqual(themeTokens("background-image").sort())
    expect([...RADIUS_TOKENS].sort()).toEqual(themeTokens("radius").sort())
  })
})
