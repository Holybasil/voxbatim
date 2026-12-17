import { Afacad_Flux, Open_Sans } from "next/font/google"

/**
 * The site's Latin typeface, loaded once as the variable font so every weight comes from the same file.
 * `sans.variable` sits on `<html>` and feeds Tailwind's `--font-sans`, so everything inherits it; Chinese
 * falls through that stack to LXGW WenKai GB, whose stylesheet `ChineseFont` loads once the page is idle.
 *
 * `num` is Open Sans for figures (`font-num`): time codes, durations and counts.
 *
 * `display` (page and section headings) and `caption` (caption body text, shared by the caption rows
 * and the sentence drawer) are roles on the sans face, pinned to their weights.
 */
export const sans = Afacad_Flux({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-afacad",
})

export const num = Open_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-open-sans",
})

export const display = { className: "font-medium" }

export const caption = { className: "font-sans font-normal" }
