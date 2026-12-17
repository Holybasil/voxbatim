export type DiffKind = "same" | "removed" | "added"

export interface DiffPart {
  kind: DiffKind
  text: string
}

interface Run {
  same: string
  removed: string
  added: string
}

const TOKEN = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}'’])+|\s+|[^]/gu

export const tokenize = (text: string) => text.match(TOKEN) ?? []

const lengthOf = (text: string) => Array.from(text).length

const tokenRuns = (from: string[], to: string[]): Run[] => {
  const rows = from.length + 1
  const cols = to.length + 1
  const table = new Uint16Array(rows * cols)
  for (let i = from.length - 1; i >= 0; i--) {
    for (let j = to.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        from[i] === to[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1])
    }
  }

  const runs: Run[] = []
  const push = (kind: DiffKind, token: string) => {
    const last = runs.at(-1)
    if (kind === "same") {
      if (last && last.removed === "" && last.added === "") last.same += token
      else runs.push({ same: token, removed: "", added: "" })
      return
    }
    const target = last && last.same === "" ? last : undefined
    const run = target ?? { same: "", removed: "", added: "" }
    if (!target) runs.push(run)
    run[kind] += token
  }

  let i = 0
  let j = 0
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && from[i] === to[j]) {
      push("same", from[i])
      i++
      j++
    } else if (j < to.length && (i === from.length || table[i * cols + j + 1] >= table[(i + 1) * cols + j])) {
      push("added", to[j])
      j++
    } else {
      push("removed", from[i])
      i++
    }
  }
  return runs
}

const isChange = (run: Run | undefined) => run !== undefined && run.same === ""

const editLength = (run: Run) => Math.max(lengthOf(run.removed), lengthOf(run.added))

const absorbShortEqualities = (runs: Run[]) => {
  let changed = true
  while (changed) {
    changed = false
    for (let index = 1; index < runs.length - 1; index++) {
      const before = runs[index - 1]
      const equal = runs[index]
      const after = runs[index + 1]
      if (!isChange(before) || isChange(equal) || !isChange(after)) continue
      const size = lengthOf(equal.same)
      if (size > editLength(before) || size > editLength(after)) continue
      runs.splice(index - 1, 3, {
        same: "",
        removed: before.removed + equal.same + after.removed,
        added: before.added + equal.same + after.added,
      })
      changed = true
      break
    }
  }
  return runs
}

export const diffText = (from: string, to: string): DiffPart[] => {
  if (from === to) return from === "" ? [] : [{ kind: "same", text: from }]
  const runs = absorbShortEqualities(tokenRuns(tokenize(from), tokenize(to)))
  return runs.flatMap((run): DiffPart[] =>
    isChange(run)
      ? [
          ...(run.removed ? [{ kind: "removed" as const, text: run.removed }] : []),
          ...(run.added ? [{ kind: "added" as const, text: run.added }] : []),
        ]
      : [{ kind: "same", text: run.same }],
  )
}
