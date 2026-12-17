import { describe, expect, it } from "vitest"

import { cn } from "@/lib/utils"

import { buttonVariants } from "./button"

const classes = (props: Parameters<typeof buttonVariants>[0]) => cn(buttonVariants(props)).split(" ")

const ICONS = ["icon-solid", "icon-chip", "icon"] as const
const TEXTUAL = ["primary", "danger", "text"] as const
const SIZES = ["sm", "md", "lg"] as const

describe("buttonVariants", () => {
  it.each(TEXTUAL.flatMap(variant => SIZES.map(size => [variant, size] as const)))(
    "%s %s has one height and side padding",
    (variant, size) => {
      const list = classes({ variant, size })
      expect(list.filter(c => /^h-\d+$/.test(c))).toHaveLength(1)
      expect(list.filter(c => /^px-\d+$/.test(c))).toHaveLength(1)
    },
  )

  it("sizes the textual buttons 32 / 40 / 48px", () => {
    expect(classes({ variant: "primary", size: "sm" })).toContain("h-8")
    expect(classes({ variant: "primary", size: "md" })).toContain("h-10")
    expect(classes({ variant: "primary", size: "lg" })).toContain("h-12")
  })

  it.each(ICONS.flatMap(variant => [...SIZES, "inline" as const].map(size => [variant, size] as const)))(
    "%s %s takes no height, padding or text size from the size",
    (variant, size) => {
      const list = classes({ variant, size })
      expect(list.some(c => /^(h|px)-\d+$/.test(c) || /^text-(meta|note)$/.test(c))).toBe(false)
      const [small, usual] = variant === "icon-chip" ? ["size-7", "size-9"] : ["size-9", "size-11"]
      expect(list.filter(c => /^size-\d+$/.test(c))).toEqual([size === "sm" ? small : usual])
    },
  )

  it("draws every chip's disc on the button itself, so the box is what shows", () => {
    for (const size of [...SIZES, "inline" as const]) {
      const list = classes({ variant: "icon-chip", size })
      expect(list.some(c => c.includes("before:"))).toBe(false)
      expect(list).toEqual(expect.arrayContaining(["bg-scrim/30", "backdrop-blur-sm"]))
    }
  })

  it("fills the destructive confirm with a tint of its red", () => {
    for (const size of SIZES) expect(classes({ variant: "danger", size })).toContain("bg-danger/10")
  })

  it("lays an inline text button out as text", () => {
    const list = classes({ variant: "text", size: "inline" })
    expect(list).toContain("inline")
    expect(list).not.toContain("inline-flex")
  })

  it("dims every kind of unpressable, but only a disabled button ignores the pointer", () => {
    const list = classes({})
    expect(list).toEqual(
      expect.arrayContaining([
        "disabled:opacity-40",
        "aria-disabled:opacity-40",
        "data-disabled:opacity-40",
        "disabled:pointer-events-none",
      ]),
    )
    expect(list.some(c => /^(aria|data)-disabled:pointer-events-none$/.test(c))).toBe(false)
  })

  it("keeps a caller's own layout classes", () => {
    expect(classes({ variant: "icon", className: "ml-auto shrink-0" })).toEqual(
      expect.arrayContaining(["ml-auto", "shrink-0", "size-11"]),
    )
  })
})
