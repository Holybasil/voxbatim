import { describe, expect, it } from "vitest"

import { type DiffPart, diffText, tokenize } from "./text-diff"

const sideOf = (parts: readonly DiffPart[], side: "from" | "to") =>
  parts
    .filter(part => part.kind === "same" || part.kind === (side === "from" ? "removed" : "added"))
    .map(part => part.text)
    .join("")

const roundTrips = (from: string, to: string) => {
  const parts = diffText(from, to)
  expect(sideOf(parts, "from")).toBe(from)
  expect(sideOf(parts, "to")).toBe(to)
  return parts
}

describe("tokenize", () => {
  it("splits Chinese by character and English by word, keeping spaces and punctuation as their own tokens", () => {
    expect(tokenize("记录 everything that’s 激活。")).toEqual([
      "记",
      "录",
      " ",
      "everything",
      " ",
      "that’s",
      " ",
      "激",
      "活",
      "。",
    ])
  })
})

describe("diffText", () => {
  it("returns the text as one unchanged part when nothing changed", () => {
    expect(diffText("记录所有被激活的部分", "记录所有被激活的部分")).toEqual([
      { kind: "same", text: "记录所有被激活的部分" },
    ])
    expect(diffText("", "")).toEqual([])
  })

  it("marks an insertion in Chinese by character", () => {
    expect(roundTrips("记录所有被激活的部分", "记录所有被激活（亮起来）的部分")).toEqual([
      { kind: "same", text: "记录所有被激活" },
      { kind: "added", text: "（亮起来）" },
      { kind: "same", text: "的部分" },
    ])
  })

  it("replaces English by whole words", () => {
    expect(
      roundTrips(
        "The scanner will record everything that activates when the patient hears a familiar voice.",
        "The scanner will record everything that activates when the patient hears its own name.",
      ),
    ).toEqual([
      { kind: "same", text: "The scanner will record everything that activates when the patient hears " },
      { kind: "removed", text: "a familiar voice" },
      { kind: "added", text: "its own name" },
      { kind: "same", text: "." },
    ])
  })

  it("handles one side empty", () => {
    expect(roundTrips("", "新的说明")).toEqual([{ kind: "added", text: "新的说明" }])
    expect(roundTrips("旧的说明", "")).toEqual([{ kind: "removed", text: "旧的说明" }])
  })

  it("keeps a rewritten Chinese explanation readable instead of shredding it on shared common characters", () => {
    const from =
      "“activate” 在此作不及物动词，意为（神经元、脑区、特征）被激活，是神经科学和AI可解释性领域的常用说法，学习者通常只会用它的及物用法。"
    const to =
      "“activate” 在此作不及物动词，意为（神经元、脑区、特征）被激活。不及物用法不说是谁激活的，只描述状态变化，意思近似 “everything that is activated”，但不暗示外部施事。这是神经科学和AI可解释性领域的常用说法，学习者通常只会用它的及物用法。"
    const parts = roundTrips(from, to)
    expect(parts.filter(part => part.kind !== "same").length).toBeLessThanOrEqual(3)
    expect(parts[0]).toEqual({ kind: "same", text: "“activate” 在此作不及物动词，意为（神经元、脑区、特征）被激活" })
    expect(parts.at(-1)?.text.endsWith("神经科学和AI可解释性领域的常用说法，学习者通常只会用它的及物用法。")).toBe(true)
  })

  it("does not interleave red and green when two unrelated sentences share a few characters", () => {
    const parts = roundTrips("当病人听到熟悉的声音时", "当病人听到自己的名字时")
    expect(parts).toEqual([
      { kind: "same", text: "当病人听到" },
      { kind: "removed", text: "熟悉的声音" },
      { kind: "added", text: "自己的名字" },
      { kind: "same", text: "时" },
    ])
  })
})
