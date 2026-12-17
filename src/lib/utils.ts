import { type ClassValue, clsx } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

export const TEXT_TOKENS = ["label", "meta", "body", "lead", "sentence", "heading", "caption", "title"]

export const COLOR_TOKENS = [
  "fg",
  "fg-soft",
  "fg-muted",
  "fg-faint",
  "on-fg",
  "page",
  "panel",
  "raised",
  "scrim",
  "danger",
  "danger-fill",
  "success",
  "learned",
  "fresh",
  "caution",
  "highlight",
  "on-highlight",
  "focus",
  "accent",
]

export const BACKGROUND_IMAGE_TOKENS = ["page-gradient"]

export const RADIUS_TOKENS = ["mark", "cover", "row", "card", "panel"]

export const CONTAINER_TOKENS = ["page", "reading"]

const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: TEXT_TOKENS, color: COLOR_TOKENS, container: CONTAINER_TOKENS, radius: RADIUS_TOKENS },
    classGroups: { "bg-image": [{ bg: BACKGROUND_IMAGE_TOKENS }] },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
