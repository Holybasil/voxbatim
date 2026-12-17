import { ESLint } from "eslint"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

import config from "../eslint.config.mjs"
import { crashSwitchFiles } from "./check-build.mjs"
import { findStrayScrollbarStyling, findTouchCallout } from "./check-design-tokens.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const eslint = new ESLint({ cwd: root })

const messagesFor = async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) })
  return result.messages.filter(message => message.ruleId !== "prettier/prettier").map(message => message.message)
}

const EPISODE = "src/app/podcasts/[slug]/_components"
const RECORDS = "src/app/(site)/records/[[...target]]/_components"

const flagged = [
  {
    rule: "22 store provider in a layout",
    path: "src/app/layout.tsx",
    code: `import { PodcastStoreProvider } from "@/providers/podcast-store-provider"\nexport const x = PodcastStoreProvider\n`,
    expect: "Mount PodcastStoreProvider in the episode page",
  },
  {
    rule: "24 store read outside PodcastPlayer",
    path: "src/hooks/use-sentence-playback.ts",
    code: `import { usePodcastStore } from "@/providers/podcast-store-provider"\nexport const x = usePodcastStore\n`,
    expect: "Read the episode store only from",
  },
  {
    rule: "137 store type from a relative path",
    path: "src/components/Foo/index.tsx",
    code: `import type { PodcastStore } from "../../stores/podcast"\nexport type X = PodcastStore\n`,
    expect: "Read the episode store only from",
  },
  {
    rule: "23 useSearchParams in MentorDialog",
    path: "src/components/MentorDialog/X.tsx",
    code: `import { useSearchParams } from "next/navigation"\nexport const a = useSearchParams\n`,
    expect: "useSearchParams drops its captions",
  },
  {
    rule: "23 nuqs on the episode page",
    path: `${EPISODE}/X/index.tsx`,
    code: `import { useQueryState } from "nuqs"\nexport const a = useQueryState\n`,
    expect: "nuqs reads useSearchParams",
  },
  {
    rule: "255 plain anchor to an episode",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <a href="/podcasts/b">d</a>\n`,
    expect: "Link to an episode through EpisodeLink",
  },
  {
    rule: "255 plain anchor with a template href",
    path: "src/components/X/index.tsx",
    code: "export const A = ({ s }: { s: string }) => <a href={`/podcasts/${s}`}>d</a>\n",
    expect: "Link to an episode through EpisodeLink",
  },
  {
    rule: "44 role=button",
    path: `${EPISODE}/PodcastRollingCaptions/Row.tsx`,
    code: `export const A = () => <span role="button">c</span>\n`,
    expect: 'instead of role="button"',
  },
  {
    rule: "44 tabIndex on a row",
    path: `${EPISODE}/PodcastRollingCaptions/Row.tsx`,
    code: `export const A = () => <div data-index={1} tabIndex={0}>a</div>\n`,
    expect: "Leave caption rows out of the tab order",
  },
  {
    rule: "44 tabIndex before data-index",
    path: `${EPISODE}/PodcastRollingCaptions/Row.tsx`,
    code: `export const A = () => <div tabIndex={0} data-index={1}>a</div>\n`,
    expect: "Leave caption rows out of the tab order",
  },
  {
    rule: "68 touch callout in a style",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <p style={{ WebkitTouchCallout: "none" }} />\n`,
    expect: "Leave -webkit-touch-callout",
  },
  {
    rule: "68 touch callout in a class",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <p className="[-webkit-touch-callout:none]" />\n`,
    expect: "Leave -webkit-touch-callout",
  },
  {
    rule: "110 mutate from useSaveUnit",
    path: "src/components/X/index.tsx",
    code: `export const A = () => { const { mutate } = useSaveUnit(); return mutate }\n`,
    expect: "Call mutateAsync",
  },
  {
    rule: "110 mutate on a units mutation",
    path: "src/hooks/use-save-expression.ts",
    code: `export const f = (save: any) => save.mutate(1)\n`,
    expect: "Call mutateAsync",
  },
  {
    rule: "110 units mutation hooks outside their callers",
    path: "src/components/X/index.tsx",
    code: `import { useSaveUnit } from "@/lib/units-sync"\nexport const a = useSaveUnit\n`,
    expect: "Save, remove or re-source a unit through useSaveExpression",
  },
  {
    rule: "110 units mutation hooks by a relative path",
    path: "src/lib/x.ts",
    code: `import { useSaveUnit } from "./units-sync"\nexport const a = useSaveUnit\n`,
    expect: "Save, remove or re-source a unit through useSaveExpression",
  },
  {
    rule: "112 localStorage in the units path",
    path: "src/lib/units-sync.ts",
    code: `export const f = () => window.localStorage.setItem("a", "b")\n`,
    expect: "Keep units and review state on the server",
  },
  {
    rule: "170 localStorage in review",
    path: "src/app/(site)/review/_components/X/index.tsx",
    code: `export const f = () => localStorage.setItem("a", "b")\n`,
    expect: "Keep units and review state on the server",
  },
  {
    rule: "170 sessionStorage in a review module",
    path: "src/lib/review-queue.ts",
    code: `export const f = () => sessionStorage.setItem("a", "b")\n`,
    expect: "Keep units and review state on the server",
  },
  {
    rule: "136 progress import while playing a sentence",
    path: "src/lib/sentence-audio.ts",
    code: `import { saveProgress } from "@/lib/episode-progress-sync"\nexport const f = saveProgress\n`,
    expect: "Play a single sentence without touching progress",
  },
  {
    rule: "136 progress endpoint while playing a sentence",
    path: "src/hooks/use-sentence-playback.ts",
    code: `export const f = () => fetch("/api/progress")\n`,
    expect: "Play a single sentence without touching progress",
  },
  {
    rule: "136 progress query key while playing a sentence",
    path: "src/lib/episode-assets.ts",
    code: `export const f = (k: unknown) => k === PROGRESS_KEY\n`,
    expect: "Play a single sentence without touching progress",
  },
  {
    rule: "189 fetch handler",
    path: "src/lib/service-worker.ts",
    code: `declare const worker: any\nworker.addEventListener("fetch", () => {})\n`,
    expect: "Give the service worker a push handler only",
  },
  {
    rule: "189 bare fetch listener",
    path: "src/lib/service-worker.ts",
    code: `addEventListener("fetch", () => {})\n`,
    expect: "Give the service worker a push handler only",
  },
  {
    rule: "189 onfetch",
    path: "src/lib/service-worker.ts",
    code: `declare const worker: any\nworker.onfetch = null\n`,
    expect: "Give the service worker a push handler only",
  },
  {
    rule: "199 play=1 in a link",
    path: "src/components/ContinueCard/index.tsx",
    code: "export const a = (s: string) => `/podcasts/${s}?play=1`\n",
    expect: "Start playback through ListenPill",
  },
  {
    rule: "199 play set on search params",
    path: "src/components/ContinueCard/index.tsx",
    code: `export const a = (p: URLSearchParams) => p.set("play", "1")\n`,
    expect: "Start playback through ListenPill",
  },
  {
    rule: "199 play in a params object",
    path: "src/components/ContinueCard/index.tsx",
    code: `export const a = () => new URLSearchParams({ play: "1" })\n`,
    expect: "Start playback through ListenPill",
  },
  {
    rule: "201 ListenPill inside a link",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <EpisodeLink href={h}><div><ListenPill slug="s" /></div></EpisodeLink>\n`,
    expect: "Render ListenPill as a sibling of the card's link",
  },
  {
    rule: "209 unload listener",
    path: "src/lib/x.ts",
    code: `window.addEventListener("beforeunload", () => {})\n`,
    expect: "Save on visibilitychange",
  },
  {
    rule: "209 bare unload listener",
    path: "src/lib/x.ts",
    code: `addEventListener("beforeunload", () => {})\n`,
    expect: "Save on visibilitychange",
  },
  {
    rule: "209 unload listener as a template literal",
    path: "src/lib/x.ts",
    code: "window.addEventListener(`unload`, () => {})\n",
    expect: "Save on visibilitychange",
  },
  {
    rule: "209 onunload",
    path: "src/lib/x.ts",
    code: `window.onunload = null\n`,
    expect: "Save on visibilitychange",
  },
  {
    rule: "227 aria-pressed on the trigger",
    path: `${EPISODE}/Player/index.tsx`,
    code: `export const A = () => <button aria-pressed={true} />\n`,
    expect: "Put the marked state in the trigger's aria-label",
  },
  {
    rule: "227 aria-disabled in CountdownMenu",
    path: "src/components/CountdownMenu/index.tsx",
    code: `export const A = () => <button aria-disabled="true" />\n`,
    expect: "Put the marked state in the trigger's aria-label",
  },
  {
    rule: "236 middleware file",
    path: "src/middleware.ts",
    code: `export const middleware = () => {}\n`,
    expect: "Route through next.config.ts",
  },
  {
    rule: "236 proxy file",
    path: "proxy.ts",
    code: `export const proxy = () => {}\n`,
    expect: "Route through next.config.ts",
  },
  {
    rule: "241 scrollbar class",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <div className="[scrollbar-width:thin]" />\n`,
    expect: "Hide a scrollbar with no-scrollbar",
  },
  {
    rule: "241 scrollbar style",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <div style={{ scrollbarColor: "red" }} />\n`,
    expect: "Hide a scrollbar with no-scrollbar",
  },
  {
    rule: "241 blur on a bar",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <ChromeBar edge="top" className="backdrop-blur-md" />\n`,
    expect: "Leave the blur to ChromeFrame",
  },
  {
    rule: "258 axios",
    path: "src/lib/x.ts",
    code: `import axios from "axios"\nexport default axios\n`,
    expect: "Request with plain fetch",
  },
  {
    rule: "258 axios subpath",
    path: "src/lib/x.ts",
    code: `import x from "axios/unsafe/core/AxiosHeaders.js"\nexport default x\n`,
    expect: "Request with plain fetch",
  },
  {
    rule: "262 source child",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <audio><source src="a.mp3" /></audio>\n`,
    expect: "Give <audio> its src directly",
  },
  {
    rule: "262 created source",
    path: "src/lib/x.ts",
    code: `export const b = () => document.createElement("source")\n`,
    expect: "Give <audio> its src directly",
  },
  {
    rule: "263 seek on move",
    path: `${EPISODE}/Player/index.tsx`,
    code: `export const A = (a: HTMLAudioElement) => <S onValueChange={v => { a.currentTime = v }} />\n`,
    expect: "Seek on release in onValueCommitted",
  },
  {
    rule: "263 seekTo on move",
    path: `${EPISODE}/Player/index.tsx`,
    code: `export const A = (seekTo: (n: number) => void) => <S onValueChange={v => seekTo(v)} />\n`,
    expect: "Seek on release in onValueCommitted",
  },
  {
    rule: "263 handler passed by name",
    path: `${EPISODE}/Player/index.tsx`,
    code: `export const A = (h: () => void) => <S onValueChange={h} />\n`,
    expect: "Seek on release in onValueCommitted",
  },
  {
    rule: "126 NuqsAdapter outside QueryProvider",
    path: "src/app/layout.tsx",
    code: `export const A = () => <NuqsAdapter><QueryProvider>a</QueryProvider></NuqsAdapter>\n`,
    expect: "Mount NuqsAdapter inside QueryProvider",
  },
  {
    rule: "126 SavedList without Suspense",
    path: `${RECORDS}/Records/RecordsBody.tsx`,
    code: `export const A = () => <div><SavedList /></div>\n`,
    expect: "Wrap SavedList in a Suspense",
  },
  {
    rule: "41 word transition",
    path: "src/components/caption-parts.tsx",
    code: `export const c = "transition-colors duration-150"\n`,
    expect: "Keep the word transition at duration-75",
  },
  {
    rule: "41 word transition in records",
    path: `${RECORDS}/CaptionParts/index.tsx`,
    code: `export const c = "transition-colors"\n`,
    expect: "Keep the word transition at duration-75",
  },
  {
    rule: "154 src importing scripts/",
    path: "src/lib/x.ts",
    code: `import { slugifyChannel } from "../../scripts/lib/channel.mjs"\nexport const a = slugifyChannel\n`,
    expect: "src/ never imports from scripts/",
  },
  {
    rule: "154 scripts importing @/",
    path: "scripts/lib/x.mjs",
    code: `import { slugifyChannel } from "@/lib/channels"\nexport const a = slugifyChannel\n`,
    expect: "scripts/ never imports from src/",
  },
  {
    rule: "154 scripts importing src/ by a relative path",
    path: "scripts/x.mjs",
    code: `import { slugifyChannel } from "../src/lib/channels.ts"\nexport const a = slugifyChannel\n`,
    expect: "scripts/ never imports from src/",
  },
  {
    rule: "154 src importing scripts/ dynamically",
    path: "src/lib/x.ts",
    code: `export const a = () => import("../../scripts/lib/channel.mjs")\n`,
    expect: "src/ never imports from scripts/",
  },
  {
    rule: "154 scripts importing @/ dynamically",
    path: "scripts/x.mjs",
    code: `export const a = () => import("@/lib/channels")\n`,
    expect: "scripts/ never imports from src/",
  },
  {
    rule: "global motion import still applies on the episode page",
    path: `${EPISODE}/Player/index.tsx`,
    code: `import { motion } from "motion/react"\nexport const a = motion\n`,
    expect: "Render m from motion/react-m",
  },
  {
    rule: "global lazy rule still applies in the service worker",
    path: "src/lib/service-worker.ts",
    code: `import dynamic from "next/dynamic"\nexport const a = dynamic\n`,
    expect: "Load a piece lazily through lazyPiece",
  },
  {
    rule: "global EpisodeLink rule still applies in MentorDialog",
    path: "src/components/MentorDialog/X.tsx",
    code: `import Link from "next/link"\nexport const A = () => <Link href="/podcasts/a">a</Link>\n`,
    expect: "Link to an episode through EpisodeLink",
  },
  {
    rule: "187 shared importing src",
    path: "shared/x.ts",
    code: `import { cn } from "../src/lib/utils"\nexport const a = cn\n`,
    expect: "Keep shared/ self-contained",
  },
  {
    rule: "187 shared importing a Node module",
    path: "shared/x.ts",
    code: `import { readFileSync } from "node:fs"\nexport const a = readFileSync\n`,
    expect: "Keep shared/ self-contained",
  },
  {
    rule: "187 shared importing a subfolder",
    path: "shared/x.ts",
    code: `import { a } from "./sub/a.ts"\nexport const b = a\n`,
    expect: "Keep shared/ self-contained",
  },
  {
    rule: "187 shared using an enum",
    path: "shared/x.ts",
    code: `export enum E {\n  A,\n}\n`,
    expect: "Write only TypeScript that Node can strip",
  },
  {
    rule: "187 shared using an angle-bracket assertion",
    path: "shared/x.ts",
    code: `export const a = (v: unknown) => <string>v\n`,
    expect: "Write only TypeScript that Node can strip",
  },
  {
    rule: "187 shared importing scripts dynamically",
    path: "shared/x.ts",
    code: `export const a = () => import("../scripts/lib/r2.mjs")\n`,
    expect: "Keep shared/ self-contained",
  },
]

const allowed = [
  {
    rule: "154 scripts importing scripts/lib",
    path: "scripts/x.mjs",
    code: `import { slugifyChannel } from "./lib/channel.mjs"\nexport const a = slugifyChannel\n`,
    absent: "scripts/ never imports from src/",
  },
  {
    rule: "199 ListenPill sets play=1",
    path: "src/components/ListenPill/index.tsx",
    code: "export const a = (s: string) => `/podcasts/${s}?play=1`\n",
    absent: "Start playback through ListenPill",
  },
  {
    rule: "199 tests may mention play=1",
    path: "src/lib/episode-intent.test.ts",
    code: `export const a = "/podcasts/a?play=1"\n`,
    absent: "Start playback through ListenPill",
  },
  {
    rule: "24 Player reads the store",
    path: `${EPISODE}/Player/index.tsx`,
    code: `import { usePodcastStore } from "@/providers/podcast-store-provider"\nexport const x = usePodcastStore\n`,
    absent: "Read the episode store only from",
  },
  {
    rule: "24 the episode page mounts the provider",
    path: "src/app/podcasts/[slug]/page.tsx",
    code: `import { PodcastStoreProvider } from "@/providers/podcast-store-provider"\nexport const x = PodcastStoreProvider\n`,
    absent: "Read the episode store only from",
  },
  {
    rule: "110 useSaveExpression uses the units mutation hooks",
    path: "src/hooks/use-save-expression.ts",
    code: `import { useSaveUnit } from "@/lib/units-sync"\nexport const a = useSaveUnit\n`,
    absent: "Save, remove or re-source a unit through useSaveExpression",
  },
  {
    rule: "255 plain anchor elsewhere",
    path: "src/components/X/index.tsx",
    code: `export const A = () => <a href="/records">r</a>\n`,
    absent: "Link to an episode through EpisodeLink",
  },
  {
    rule: "126 SavedList under Suspense",
    path: `${RECORDS}/Records/RecordsBody.tsx`,
    code: `export const A = () => <Suspense><div><SavedList /></div></Suspense>\n`,
    absent: "Wrap SavedList in a Suspense",
  },
  {
    rule: "41 word transition at duration-75",
    path: "src/components/caption-parts.tsx",
    code: `export const c = "transition-colors duration-75"\n`,
    absent: "Keep the word transition at duration-75",
  },
  {
    rule: "187 shared importing a file beside it",
    path: "shared/x.ts",
    code: `import { isRecord } from "./guards.ts"\nimport ipa from "./ipa.json" with { type: "json" }\nexport const a = [isRecord, ipa]\n`,
    absent: "Keep shared/ self-contained",
  },
  {
    rule: "187 shared tests importing node:test",
    path: "shared/x.test.mjs",
    code: `import { it } from "node:test"\nexport const a = it\n`,
    absent: "Keep shared/ self-contained",
  },
]

describe("runtime lint rules", () => {
  for (const { rule, path, code, expect } of flagged) {
    it(`flags ${rule}`, async () => {
      const messages = await messagesFor(path, code)
      assert.ok(
        messages.some(message => message.includes(expect)),
        `expected "${expect}" in:\n${messages.join("\n")}`,
      )
    })
  }

  for (const { rule, path, code, absent } of allowed) {
    it(`allows ${rule}`, async () => {
      const messages = await messagesFor(path, code)
      assert.ok(
        !messages.some(message => message.includes(absent)),
        `unexpected "${absent}" in:\n${messages.join("\n")}`,
      )
    })
  }

  it("leaves the built-in restriction rules to one block, so no scoped block replaces them", () => {
    const owners = config.filter(
      block => block.rules && ("no-restricted-imports" in block.rules || "no-restricted-syntax" in block.rules),
    )
    assert.equal(owners.length, 1)
  })
})

describe("findTouchCallout", () => {
  it("finds -webkit-touch-callout anywhere in CSS", () => {
    const css = `.a {\n  color: red;\n}\n.b {\n  -webkit-touch-callout: none;\n}\n`
    assert.deepEqual(findTouchCallout(css), [{ line: 5 }])
  })

  it("finds nothing in CSS without it", () => {
    assert.deepEqual(findTouchCallout(`.a {\n  user-select: none;\n}\n`), [])
  })
})

describe("findStrayScrollbarStyling", () => {
  it("allows scrollbar-width inside @utility no-scrollbar", () => {
    const css = `@utility no-scrollbar {\n  scrollbar-width: none;\n\n  &::-webkit-scrollbar {\n    display: none;\n  }\n}\n`
    assert.deepEqual(findStrayScrollbarStyling(css), [])
  })

  it("finds scrollbar-width and scrollbar-color outside it", () => {
    const css = [
      "@utility chrome-scroller {",
      "  scrollbar-width: thin;",
      "}",
      "@utility no-scrollbar {",
      "  scrollbar-width: none;",
      "}",
      "html {",
      "  scrollbar-color: red blue;",
      "}",
      "",
    ].join("\n")
    assert.deepEqual(findStrayScrollbarStyling(css), [
      { line: 2, property: "scrollbar-width" },
      { line: 8, property: "scrollbar-color" },
    ])
  })
})

describe("crashSwitchFiles", () => {
  const dir = mkdtempSync(join(tmpdir(), "crash-switch-"))
  after(() => rmSync(dir, { recursive: true, force: true }))

  it("lists the chunks that carry the crash switch", () => {
    mkdirSync(join(dir, "chunks"), { recursive: true })
    writeFileSync(join(dir, "chunks", "a.js"), 'throw new Error("Crash switch: "+e)')
    writeFileSync(join(dir, "chunks", "b.js"), "throw new Error(e)")
    writeFileSync(join(dir, "c.css"), ".a{content:'Crash switch:'}")
    assert.deepEqual(crashSwitchFiles(dir), [join(dir, "chunks", "a.js")])
  })
})
