import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  holdBranch,
  holdRefusals,
  noPushAccess,
  parkRefusals,
  parkedBranch,
  parkedListChange,
  pushRefusals,
  releaseStrays,
  releasedList,
} from "./night-push.ts"

const slug = "myles-palmer"
const own = {
  hash: "a83d3a6f00",
  short: "a83d3a6",
  subject: "feat(content): add Myles Palmer",
  files: [`public/podcast-folder/${slug}/index.csv`, "public/podcast-folder/index.json"],
}
const clean = { slug, branch: "main", commit: own.hash, ahead: [own], behind: 0 }
const fix = {
  hash: "2032b5cf00",
  short: "2032b5c",
  subject: "fix(captions): 11 words whisper dropped in Myles Palmer",
  files: [`public/podcast-folder/${slug}/index.csv`, `public/podcast-folder/${slug}/index.zh.json`],
}

describe("noPushAccess", () => {
  for (const [name, stderr] of [
    [
      "someone else's repository over https",
      "remote: Permission to ada/app.git denied to bob.\nfatal: unable to access 'https://github.com/ada/app.git/': The requested URL returned error: 403",
    ],
    ["someone else's repository over ssh", "ERROR: Permission to ada/app.git denied to bob."],
    [
      "no GitHub credentials at all",
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    ],
    [
      "a repository that is gone",
      "remote: Repository not found.\nfatal: repository 'https://github.com/ada/x/' not found",
    ],
  ])
    it(`recognizes ${name}`, () => assert.equal(noPushAccess(stderr), true))

  for (const [name, stderr] of [
    ["being offline", "fatal: unable to access 'https://github.com/ada/app.git/': Could not resolve host: github.com"],
    ["commits only GitHub has", "! [rejected] main -> main (non-fast-forward)"],
  ])
    it(`leaves ${name} to the checks that follow`, () => assert.equal(noPushAccess(stderr), false))
})

describe("pushRefusals", () => {
  it("lets the night's own commit go out when it is the only one ahead", () => {
    assert.deepEqual(pushRefusals(clean), [])
  })

  it("lets a later commit through when it touches only this episode's own folder", () => {
    assert.deepEqual(pushRefusals({ ...clean, ahead: [fix, own] }), [])
  })

  const code = {
    hash: "0b4b908f00",
    short: "0b4b908",
    subject: "feat(nav): flat active tab",
    files: ["src/components/site-nav.tsx", "public/podcast-folder/index.json"],
  }

  it("lets other code commits go out with it", () => {
    assert.deepEqual(pushRefusals({ ...clean, ahead: [code, own] }), [])
    assert.deepEqual(pushRefusals({ ...clean, ahead: [own, code] }), [])
  })

  const docs = {
    hash: "c50c57a000",
    short: "c50c57a",
    subject: "docs: how a night is held back",
    files: ["CLAUDE.md", "README.md", "claude-config/rules/pipeline.md"],
  }

  it("lets unpushed docs-only commits go out with it, before or after", () => {
    const prompt = { ...docs, hash: "0c1a0de000", short: "0c1a0de", files: [".claude/routine/local-task-prompt.md"] }
    assert.deepEqual(pushRefusals({ ...clean, ahead: [own, docs] }), [])
    assert.deepEqual(pushRefusals({ ...clean, ahead: [prompt, own, docs] }), [])
  })

  const merge = {
    hash: "4ab6fcc000",
    short: "4ab6fcc",
    subject: "Merge branch 'player'",
    merge: true,
    files: [],
  }

  it("lets a merge that changed nothing beyond its parents go out with it", () => {
    assert.deepEqual(pushRefusals({ ...clean, ahead: [own, merge, docs] }), [])
  })

  it("refuses when GitHub has commits this checkout does not", () => {
    assert.match(pushRefusals({ ...clean, behind: 2 }).join(), /2/)
  })

  it("refuses off main", () => {
    assert.match(pushRefusals({ ...clean, branch: "spike" }).join(), /spike/)
  })

  it("refuses when nothing is ahead, which is what an episode already pushed looks like", () => {
    assert.equal(pushRefusals({ ...clean, ahead: [] }).length, 1)
  })

  it("refuses when the run recorded no commit", () => {
    assert.equal(pushRefusals({ ...clean, commit: null }).length, 1)
  })

  it("refuses an episode that was held back", () => {
    assert.match(pushRefusals({ ...clean, held: holdBranch(slug) }).join(" "), /hold\/myles-palmer/)
  })
})

describe("holdRefusals", () => {
  const hold = { slug, branch: "main", commit: own.hash, ahead: [own], holdExists: false }
  const other = {
    hash: "77aa00bb00",
    short: "77aa00b",
    subject: "docs: trim runtime.md",
    files: ["CLAUDE.md"],
  }

  it("holds the night's own commit when it is the newest one", () => {
    assert.deepEqual(holdRefusals(hold), [])
  })

  it("takes a later fix of this episode along with it", () => {
    assert.deepEqual(holdRefusals({ ...hold, ahead: [fix, own] }), [])
  })

  it("leaves older unpushed work where it is", () => {
    assert.deepEqual(holdRefusals({ ...hold, ahead: [own, other] }), [])
  })

  it("refuses when unrelated work sits on top of it", () => {
    assert.match(holdRefusals({ ...hold, ahead: [other, own] }).join(" "), /77aa00b/)
  })

  it("refuses an episode that is already on GitHub", () => {
    assert.match(holdRefusals({ ...hold, ahead: [] }).join(" "), /already pushed/)
  })

  it("refuses off main, with no commit, or when the hold branch exists", () => {
    assert.equal(holdRefusals({ ...hold, branch: "feature" }).length, 1)
    assert.equal(holdRefusals({ ...hold, commit: null }).length, 1)
    assert.match(holdRefusals({ ...hold, holdExists: true }).join(" "), /hold\/myles-palmer/)
  })
})

describe("releaseStrays", () => {
  it("allows the episode's folder, the list and channel art only", () => {
    const files = [
      `public/podcast-folder/${slug}/index.csv`,
      "public/podcast-folder/index.json",
      "public/channel-art/the-diary.jpg",
      "public/podcast-folder/someone-else/index.csv",
      "CLAUDE.md",
    ]
    assert.deepEqual(releaseStrays(slug, files), ["public/podcast-folder/someone-else/index.csv", "CLAUDE.md"])
  })
})

describe("releasedList", () => {
  const held = { id: 23, slug, name: "Myles" }
  const mainList = [
    { id: 22, slug: "a" },
    { id: 23, slug: "b" },
  ]

  it("appends the held entry after whatever main added meanwhile, with the next id", () => {
    const { list } = releasedList(mainList, [{ id: 22, slug: "a" }, held], slug)
    assert.deepEqual(list!.at(-1), { ...held, id: 24 })
    assert.equal(list!.length, 3)
  })

  it("never reuses an id main once had, even after that episode was removed", () => {
    const { list } = releasedList(mainList, [{ id: 22, slug: "a" }, held], slug, 30)
    assert.equal(list!.at(-1)!.id, 31)
  })

  it("refuses when main already lists it or the branch does not", () => {
    assert.match(releasedList([...mainList, held], [held], slug).problem!, /already has/)
    assert.match(releasedList(mainList, [{ id: 22, slug: "a" }], slug).problem!, /has no/)
  })
})

describe("parkedListChange", () => {
  const head = [
    { id: 22, slug: "a" },
    { id: 23, slug: "b" },
  ]
  const entry = { id: 24, slug, name: "Myles" }

  it("finds the one row the run added", () => {
    assert.deepEqual(parkedListChange(head, [...head, entry], slug), { entry })
  })

  it("parks without a list change when the run never wrote a row", () => {
    assert.deepEqual(parkedListChange(head, head, slug), { entry: null })
  })

  it("refuses when the list carries any other change", () => {
    const edited = [{ id: 22, slug: "a", name: "renamed" }, head[1], entry]
    assert.match(parkedListChange(head, edited, slug).problem!, /other than this episode/)
  })

  it("refuses an episode already committed to the list, or listed twice", () => {
    assert.match(parkedListChange([...head, entry], [...head, entry], slug).problem!, /already committed/)
    assert.match(parkedListChange(head, [...head, entry, entry], slug).problem!, /2 times/)
  })
})

describe("parkRefusals", () => {
  const ready = { slug, branch: "main", committed: false, held: null, parkedExists: false, files: ["x"] }

  it("parks an uncommitted episode on main", () => {
    assert.deepEqual(parkRefusals(ready), [])
  })

  it("refuses off main, once committed, once held, or with nothing to park", () => {
    assert.equal(parkRefusals({ ...ready, branch: "hold/x" }).length, 1)
    assert.match(parkRefusals({ ...ready, committed: true })[0], /hold-night/)
    assert.match(parkRefusals({ ...ready, held: holdBranch(slug) })[0], /already held/)
    assert.match(parkRefusals({ ...ready, parkedExists: true })[0], new RegExp(parkedBranch(slug)))
    assert.match(parkRefusals({ ...ready, files: [] })[0], /no uncommitted files/)
  })
})
