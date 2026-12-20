import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  holdBranch,
  holdRefusals,
  noPushAccess,
  parkRefusals,
  parkedBranch,
  parkedListChange,
  publishOutcome,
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

describe("publishOutcome", () => {
  const pushed = { code: 0, out: "pushed: a83d3a6 feat(content): add Myles Palmer → origin/main" }
  const behind = { code: 2, out: "not pushed:\n- GitHub has 1 commits this checkout lacks; pull them first" }

  it("is live when wait-live.ts printed live:", () => {
    const live = { code: 0, out: "live: myles-palmer (the site serves b1c2d3e)" }
    assert.deepEqual(publishOutcome({ slug, held: null, push: pushed, hold: null, live }), {
      code: 0,
      line: "Live: yes, the site serves b1c2d3e",
    })
  })

  it("leaves the episode on main, holding nothing, when there is no repository to push to", () => {
    const stays = {
      code: 3,
      out: "not pushed, and the episode stays on main: you cannot push to this checkout's origin",
    }
    assert.deepEqual(publishOutcome({ slug, held: null, push: stays, hold: null, live: null }), {
      code: 3,
      line: "Live: no, nothing to push to (you cannot push to this checkout's origin); the episode stays on main, and nothing is wrong",
    })
  })

  it("holds the episode when the push was refused, and says why", () => {
    const hold = {
      code: 0,
      out: "held: a83d3a6 feat(content): add Myles Palmer → hold/myles-palmer, main is back at 9f8e7d6",
    }
    const r = publishOutcome({ slug, held: null, push: behind, hold, live: null })
    assert.equal(r.code, 2)
    assert.equal(
      r.line,
      "Live: no, not pushed (GitHub has 1 commits this checkout lacks; pull them first); held on hold/myles-palmer, so main no longer has it",
    )
  })

  it("holds the episode when the push itself failed", () => {
    const failed = { code: 1, out: "✗ git push failed: fatal: unable to access" }
    const hold = { code: 0, out: "held: a83d3a6 x → hold/myles-palmer, main is back at 9f8e7d6" }
    const r = publishOutcome({ slug, held: null, push: failed, hold, live: null })
    assert.equal(r.code, 2)
    assert.match(r.line, /not pushed \(git push failed: fatal: unable to access\); held on hold\/myles-palmer/)
  })

  it("says the commit is still on main when it could not be held either", () => {
    const hold = { code: 2, out: "not held:\n- branch hold/myles-palmer already exists" }
    const r = publishOutcome({ slug, held: null, push: behind, hold, live: null })
    assert.equal(r.code, 2)
    assert.match(
      r.line,
      /; not held either \(branch hold\/myles-palmer already exists\), the commit is still on local main$/,
    )
  })

  it("does not hold an episode that is already held, and names its branch", () => {
    const refused = {
      code: 2,
      out: "not pushed:\n- this episode is held on hold/myles-palmer; fix it there, then put it back on main with hold-night.ts --release",
    }
    const r = publishOutcome({ slug, held: "hold/myles-palmer", push: refused, hold: null, live: null })
    assert.equal(r.code, 2)
    assert.match(r.line, /; the episode is already on hold\/myles-palmer$/)
  })

  for (const [code, reason] of [
    [1, "origin/main has no public/podcast-folder/myles-palmer/"],
    [2, "not live after 15 minutes: myles-palmer (the site serves 9f8e7d6); see the deployment on Vercel"],
  ] as const)
    it(`says it was pushed but not confirmed live when wait-live.ts exits ${code}`, () => {
      const live = { code, out: `✗ ${reason}` }
      const r = publishOutcome({ slug, held: null, push: pushed, hold: null, live })
      assert.equal(r.code, 4)
      assert.equal(r.line, `Live: not confirmed, pushed to origin/main; wait-live.ts exited ${code} (${reason})`)
    })

  it("says the site was not checked when no site address is set", () => {
    const live = { code: 0, out: "no NEXT_PUBLIC_SITE_ORIGIN set: pushed, but whether it is live was not checked" }
    const r = publishOutcome({ slug, held: null, push: pushed, hold: null, live })
    assert.deepEqual(r, {
      code: 4,
      line: "Live: not checked, pushed to origin/main; no NEXT_PUBLIC_SITE_ORIGIN is set, so nothing looked at the site",
    })
  })

  it("is not confirmed live when wait-live.ts exits 0 without saying live:", () => {
    const live = { code: 0, out: "something else" }
    const r = publishOutcome({ slug, held: null, push: pushed, hold: null, live })
    assert.equal(r.code, 4)
    assert.match(r.line, /wait-live\.ts exited 0 \(something else\)$/)
  })
})
