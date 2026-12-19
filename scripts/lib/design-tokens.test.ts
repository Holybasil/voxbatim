import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  findArbitraryClassViolations,
  findCssColorLiterals,
  findOffScaleRadius,
  findOffScaleSpacing,
  findTypographyViolations,
  findZIndexLiterals,
} from "./design-tokens.ts"

describe("findZIndexLiterals", () => {
  const layers = (source, kind = "tsx") => findZIndexLiterals(source, kind).map(violation => violation.token)

  it("rejects numeric, arbitrary and variable z classes, behind any variant or negated", () => {
    assert.deepEqual(layers('"z-50 md:z-1 -z-1 before:z-5 !z-10 z-[60] z-(--layer)"'), [
      "z-50",
      "z-1",
      "-z-1",
      "z-5",
      "z-10",
      "z-[60]",
      "z-(--layer)",
    ])
  })

  it("rejects zIndex set from script in any spelling", () => {
    assert.deepEqual(
      layers(
        'style={{ zIndex: 3 }}\nstyle={{ "zIndex": 4 }}\nstyle={{ zIndex: "50" }}\nel.style.zIndex = "5"\nel.style.setProperty("z-index", "5")',
      ),
      ["zIndex: 3", '"zIndex": 4', 'zIndex: "50', 'zIndex = "5', 'setProperty("z-index"'],
    )
  })

  it("rejects an arbitrary z-index property and CSS inside a component", () => {
    assert.deepEqual(layers('"[z-index:10] md:[z-index:var(--x)]"\n<style>{`.a{z-index:5}`}</style>'), [
      "[z-index:10]",
      "[z-index:var(--x)]",
      "z-index:5",
    ])
  })

  it("allows the named layers and utilities that only contain z-", () => {
    assert.deepEqual(layers('"z-popup md:z-raised z-under before:z-edge translate-z-0 size-5"'), [])
  })

  it("allows only a bare layer variable in a CSS z-index, and checks @apply", () => {
    const css = [
      "@theme {\n  --z-index-popup: 11;\n}",
      ".a { z-index: 3; }",
      ".b { z-index: var(--z-index-popup); }",
      ".c { z-index: calc(var(--z-index-popup) + 1); }",
      ".d { @apply z-10 z-popup; }",
    ].join("\n")
    assert.deepEqual(
      findZIndexLiterals(css, "css").map(violation => [violation.line, violation.token]),
      [
        [4, "z-index: 3"],
        [6, "z-index: calc(var(--z-index-popup) + 1)"],
        [7, "z-10"],
      ],
    )
  })
})

const tokens = source => findArbitraryClassViolations(source).map(violation => violation.token)

describe("findArbitraryClassViolations", () => {
  it("rejects every arbitrary font size, line height and text colour", () => {
    assert.deepEqual(tokens('"text-[11px] leading-[48px] text-[#b3b3b3]"'), [
      "text-[11px]",
      "leading-[48px]",
      "text-[#b3b3b3]",
    ])
    assert.deepEqual(tokens('"placeholder:text-[#b3b3b3] md:text-[length:2rem]"'), [
      "text-[#b3b3b3]",
      "text-[length:2rem]",
    ])
  })

  it("rejects an arbitrary colour on any colour utility", () => {
    assert.deepEqual(
      tokens(
        '"bg-[#1c1c1c] decoration-[#f6c244] border-t-[rgb(0_0_0)] shadow-[0_0_0_1px_#fff] ring-[var(--color-fg)]"',
      ),
      [
        "bg-[#1c1c1c]",
        "decoration-[#f6c244]",
        "border-t-[rgb(0_0_0)]",
        "shadow-[0_0_0_1px_#fff]",
        "ring-[var(--color-fg)]",
      ],
    )
  })

  it("rejects a CSS-variable shorthand on colour utilities, since the variable could hold anything", () => {
    assert.deepEqual(tokens('"bg-(--brand) text-(--size)"'), ["bg-(--brand)", "text-(--size)"])
  })

  it("allows arbitrary values that are not a size or a colour", () => {
    assert.deepEqual(
      tokens(
        '"decoration-[0.3em] underline-offset-[-0.06em] max-w-[85vw] grid-cols-[200px_1fr] transform-[translateX(100%)] ease-[cubic-bezier(0.32,0.72,0,1)] origin-(--transform-origin) border-[3px]"',
      ),
      [],
    )
  })

  it("allows tokens, opacity modifiers and bracketed variants", () => {
    assert.deepEqual(
      tokens('"text-caption md:text-caption bg-fg/10 data-[popup-open]:bg-fg/15 [&_svg]:size-4 ring-focus"'),
      [],
    )
  })

  it("reports the line a violation is on", () => {
    const [violation] = findArbitraryClassViolations('const a = 1\nconst b = "p-2"\nconst c = "text-[10px]"')
    assert.equal(violation.line, 3)
    assert.equal(violation.reason, "font size or text colour")
  })
})

describe("findCssColorLiterals", () => {
  it("flags literal colours in declarations", () => {
    const css = ".a {\n  color: #fff;\n  background: rgb(0 0 0 / 50%);\n  border-color: black;\n}"
    assert.deepEqual(
      findCssColorLiterals(css).map(({ line, token }) => [line, token]),
      [
        [2, "#fff"],
        [3, "rgb(0 0 0 / 50%)"],
        [4, "black"],
      ],
    )
  })

  it("allows literals inside @theme, where tokens are defined", () => {
    const css = "@theme {\n  --color-fg: #fafafa;\n  --color-scrim: black;\n}\n.a { color: var(--color-fg); }"
    assert.deepEqual(findCssColorLiterals(css), [])
  })

  it("allows token references, colour mixes of tokens and comments", () => {
    const css =
      "/* was #b3b3b3 */\n.a {\n  border-image: linear-gradient(transparent, color-mix(in oklab, var(--color-fg) 10%, transparent)) 1;\n  color: inherit;\n}"
    assert.deepEqual(findCssColorLiterals(css), [])
  })

  it("keeps line numbers after a stripped @theme block", () => {
    const css = "@theme {\n  --color-a: #000;\n}\n\n.b { fill: #123456; }"
    assert.equal(findCssColorLiterals(css)[0].line, 5)
  })
})

describe("findOffScaleSpacing", () => {
  const spacing = source => findOffScaleSpacing(source).map(violation => violation.token)

  it("allows every step of the scale, behind any variant", () => {
    assert.deepEqual(
      spacing('"p-0 px-px gap-1 py-2 pt-3 mb-4 gap-x-6 space-y-8 mx-12 md:pb-8 tablet:pl-4 first:*:pt-0"'),
      [],
    )
  })

  it("rejects padding, margin, gap and space values off the scale", () => {
    assert.deepEqual(spacing('"gap-5 p-0.5 mt-2.5 md:px-10 gap-y-7 space-x-1.5 ms-5"'), [
      "gap-5",
      "p-0.5",
      "mt-2.5",
      "px-10",
      "gap-y-7",
      "space-x-1.5",
      "ms-5",
    ])
  })

  it("ignores negative margins, arbitrary values and other utilities that share a prefix", () => {
    assert.deepEqual(
      spacing('"-mt-1.5 -my-2.5 pt-[calc(var(--chrome-top)+2rem)] scroll-pt-5 top-1.5 size-5 h-5 m-auto map-5"'),
      [],
    )
  })

  it("reports the line each violation is on", () => {
    assert.equal(findOffScaleSpacing('a\n"gap-5"')[0].line, 2)
  })
})

describe("findTypographyViolations", () => {
  const sizes = ["label", "meta", "body", "caption"]
  const typography = (source: string, tracking?: string[]) =>
    findTypographyViolations(source, { sizes, tracking }).map(violation => violation.token)

  it("rejects line height and letter spacing set beside a size token", () => {
    assert.deepEqual(typography('"text-body leading-relaxed leading-6 tracking-wide text-meta/7"'), [
      "leading-relaxed",
      "leading-6",
      "tracking-wide",
      "text-meta/7",
    ])
  })

  it("rejects a size behind any variant", () => {
    assert.deepEqual(
      typography('"text-body md:text-caption data-[open]:sm:text-meta group-hover/row:text-body @md:text-label"'),
      ["md:text-caption", "data-[open]:sm:text-meta", "group-hover/row:text-body", "@md:text-label"],
    )
    assert.deepEqual(typography('{cn(`text-label ${x}`, wide && "lg:text-body")}'), ["lg:text-body"])
  })

  it("rejects every weight but normal and medium", () => {
    assert.deepEqual(typography('"font-normal font-medium font-semibold font-bold font-light font-[600]"'), [
      "font-semibold",
      "font-bold",
      "font-light",
      "font-[600]",
    ])
  })

  it("allows colours behind variants, font families and a listed letter spacing", () => {
    assert.deepEqual(
      typography('"md:text-fg placeholder:text-fg-faint hover:text-fg font-num font-sans tracking-wide"', [
        "tracking-wide",
      ]),
      [],
    )
  })

  it("ignores comments", () => {
    assert.deepEqual(typography('// leading-relaxed\nconst a = "https://x" /* font-bold */\n{/* md:text-body */}'), [])
  })

  it("reports the line each violation is on", () => {
    assert.equal(findTypographyViolations('a\n"leading-6"', { sizes })[0].line, 2)
  })
})

describe("findOffScaleRadius", () => {
  const radii = ["mark", "cover", "row", "card", "panel"]
  const corners = source => findOffScaleRadius(source, { radii }).map(violation => violation.token)

  it("allows the role names, full and none, on any side and behind any variant", () => {
    assert.deepEqual(
      corners(
        '"rounded-card md:rounded-panel rounded-t-panel rounded-r-cover rounded-tl-row after:rounded-card max-md:data-starting-style:rounded-panel rounded-full wide:rounded-none !rounded-mark"',
      ),
      [],
    )
  })

  it("rejects Tailwind's own steps, a bare rounded and arbitrary values", () => {
    assert.deepEqual(
      corners('"rounded rounded-lg md:rounded-2xl rounded-t-xl rounded-b rounded-[10px] rounded-(--r)"'),
      ["rounded", "rounded-lg", "rounded-2xl", "rounded-t-xl", "rounded-b", "rounded-[10px]", "rounded-(--r)"],
    )
  })

  it("rejects an arbitrary border-radius and a radius variable that is not a role", () => {
    assert.deepEqual(
      corners(
        '"[border-radius:6px] [clip-path:inset(0_round_var(--radius-lg))] [clip-path:inset(0_round_var(--radius-card))]"',
      ),
      ["[border-radius:", "var(--radius-lg)"],
    )
  })

  it("ignores the word in comments and other utilities that share the prefix", () => {
    assert.deepEqual(corners("// rounded to the nearest second\n/* rounded corners */\nconst roundedValue = 1"), [])
  })

  it("reports the line each violation is on", () => {
    assert.equal(findOffScaleRadius('"rounded-card"\n"rounded-md"', { radii })[0].line, 2)
  })
})
