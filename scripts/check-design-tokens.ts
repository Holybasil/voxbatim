#!/usr/bin/env node
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import { join } from "node:path"

import {
  findArbitraryClassViolations,
  findCssColorLiterals,
  findOffScaleRadius,
  findOffScaleSpacing,
  findTypographyViolations,
  findZIndexLiterals,
} from "./lib/design-tokens.ts"

const DERIVED_SPACING = new Map([
  ["src/components/SiteNav/TabPill.tsx", ["p-0.5"]],
  ["src/components/PageShell/index.tsx", ["pb-24"]],
  ["src/components/MentorPanel/MentorLine.tsx", ["mt-0.5"]],
  ["src/components/MentorPanel/AskBox.tsx", ["py-2.5"]],
  ["src/app/podcasts/[slug]/_components/NoteBar/index.tsx", ["py-2.5"]],
  ["src/components/MentorPanel/PracticeSession.tsx", ["pt-1.5"]],
  ["src/components/MentorPanel/ShadowPractice.tsx", ["pt-1.5"]],
  ["src/components/ui/button.tsx", ["px-5"]],
  ["src/components/MentorDialog/index.tsx", ["pr-10", "py-2.5"]],
  ["src/app/(site)/_components/HomeShelves/index.tsx", ["mt-0.5", "mt-2.5", "gap-5"]],
  ["src/app/(site)/channels/page.tsx", ["gap-x-5"]],
])

const TRACKING = new Map([
  ["src/components/MentorPanel/GoalPopover.tsx", ["tracking-wide"]],
  ["src/components/MentorDialog/Section.tsx", ["tracking-wide"]],
  ["src/components/MentorDialog/index.tsx", ["tracking-wide"]],
])

const blankComments = css => css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "))
const lineAt = (text, index) => text.slice(0, index).split("\n").length

export const findTouchCallout = css => {
  const text = blankComments(css)
  return [...text.matchAll(/-webkit-touch-callout/g)].map(match => ({ line: lineAt(text, match.index) }))
}

export const findStrayScrollbarStyling = css => {
  const text = blankComments(css)
  const found: { line: number; property: string }[] = []
  const open: string[] = []
  let start = 0
  for (const match of text.matchAll(/[{};]|scrollbar-(?:width|color)(?=\s*:)/g)) {
    if (match[0] === "{") open.push(text.slice(start, match.index).trim())
    else if (match[0] === "}") open.pop()
    else if (match[0] !== ";" && !open.includes("@utility no-scrollbar")) {
      found.push({ line: lineAt(text, match.index), property: match[0] })
    }
    if (match[0].length === 1) start = match.index + 1
  }
  return found
}

const main = () => {
  const theme = readFileSync("src/app/globals.css", "utf-8").match(/@theme \{[\s\S]*?\n\}/)![0]
  const sizes = [...theme.matchAll(/--text-([a-z0-9]+(?:-[a-z0-9]+)*):/g)].map(match => match[1])
  const radii = [...theme.matchAll(/--radius-([a-z0-9]+(?:-[a-z0-9]+)*):/g)].map(match => match[1])

  const files: string[] = []
  const walk = dir => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(tsx?|css)$/.test(path) && !path.endsWith(".test.ts")) files.push(path)
    }
  }
  walk("src")

  const problems: string[] = []
  const offScale: string[] = []
  const typography: string[] = []
  const layers: string[] = []
  const baseStyles: string[] = []
  const corners: string[] = []
  for (const path of files) {
    const text = readFileSync(path, "utf-8")
    for (const { line, token } of findOffScaleRadius(text, { radii })) corners.push(`${path}:${line}  ${token}`)
    for (const { line, token } of findZIndexLiterals(text, path.endsWith(".css") ? "css" : "tsx")) {
      layers.push(`${path}:${line}  ${token}`)
    }
    if (path.endsWith(".css")) {
      for (const { line, token, property } of findCssColorLiterals(text)) {
        problems.push(`${path}:${line}  ${property}: ${token}  (colour literal outside @theme)`)
      }
      for (const { line } of findTouchCallout(text)) {
        baseStyles.push(
          `${path}:${line}  -webkit-touch-callout  (leave it at its default, which lets iOS draw its own Copy / Look Up menu against selected text)`,
        )
      }
      for (const { line, property } of findStrayScrollbarStyling(text)) {
        baseStyles.push(
          `${path}:${line}  ${property}  (hide a scrollbar with @utility no-scrollbar, the one place it may be set, which otherwise makes Chrome ignore ::-webkit-scrollbar and draw its default full-height scrollbar)`,
        )
      }
    } else {
      for (const { line, token, reason } of findArbitraryClassViolations(text)) {
        problems.push(`${path}:${line}  ${token}  (arbitrary ${reason})`)
      }
      for (const { line, token, reason } of findTypographyViolations(text, { sizes, tracking: TRACKING.get(path) })) {
        typography.push(`${path}:${line}  ${token}  (${reason})`)
      }
      const derived = DERIVED_SPACING.get(path) ?? []
      for (const { line, token } of findOffScaleSpacing(text)) {
        if (!derived.includes(token)) offScale.push(`${path}:${line}  ${token}`)
      }
    }
  }

  if (
    problems.length === 0 &&
    offScale.length === 0 &&
    typography.length === 0 &&
    layers.length === 0 &&
    baseStyles.length === 0 &&
    corners.length === 0
  ) {
    console.log(
      "design tokens: no arbitrary sizes or colours, no spacing off the scale, type only from the size tokens, layers only by name, scrollbars and the iOS callout left to the base styles, corners only by role",
    )
    process.exit(0)
  }

  if (problems.length > 0) {
    console.log("Sizes and colours come from the tokens in src/app/globals.css @theme.")
    console.log("These bypass them:\n")
    for (const problem of problems) console.log(`  ${problem}`)
    console.log("\nUse a token (text-meta, text-fg-muted, bg-panel…), or add one to @theme and to src/lib/utils.ts.\n")
  }

  if (offScale.length > 0) {
    console.log("Spacing between elements uses 4 / 8 / 12 / 16 / 24 / 32 / 48px (Tailwind 1 2 3 4 6 8 12).")
    console.log("These are off the scale:\n")
    for (const problem of offScale) console.log(`  ${problem}`)
    console.log("\nSnap to a step, or list a value derived from a size in DERIVED_SPACING in this script.")
  }

  if (typography.length > 0) {
    if (problems.length > 0 || offScale.length > 0) console.log("")
    console.log("Line height and letter spacing come with each text-* size token, a size is the same at every width")
    console.log("(phones change the tokens in globals.css instead), and weights are font-normal or font-medium.")
    console.log("These break that:\n")
    for (const problem of typography) console.log(`  ${problem}`)
    console.log("\nUse the token as it is, or list a letter spacing that must stay in TRACKING in this script.")
  }

  if (layers.length > 0) {
    if (problems.length > 0 || offScale.length > 0 || typography.length > 0) console.log("")
    console.log(
      "Stacking order comes only from the --z-index-* layers in src/app/globals.css, one list from bottom to top.",
    )
    console.log("These set a number instead:\n")
    for (const problem of layers) console.log(`  ${problem}`)
    console.log("\nUse a named layer (z-popup, z-search…), or add one to that list in its place and renumber.")
  }

  if (baseStyles.length > 0) {
    if (problems.length > 0 || offScale.length > 0 || typography.length > 0 || layers.length > 0) console.log("")
    console.log("Scrollbars and the iOS text callout are left to the base styles in src/app/globals.css.")
    console.log("These change them:\n")
    for (const problem of baseStyles) console.log(`  ${problem}`)
  }

  if (corners.length > 0) {
    if (
      problems.length > 0 ||
      offScale.length > 0 ||
      typography.length > 0 ||
      layers.length > 0 ||
      baseStyles.length > 0
    ) {
      console.log("")
    }
    console.log(
      `Corners come only from the radius roles in src/app/globals.css @theme (${radii.join(", ")}), or full and none.`,
    )
    console.log("These use another value:\n")
    for (const problem of corners) console.log(`  ${problem}`)
    console.log(
      "\nUse the role of what it is (rounded-card, rounded-t-panel…), or add a role to @theme and to src/lib/utils.ts.",
    )
  }
  process.exit(1)
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url))) main()
