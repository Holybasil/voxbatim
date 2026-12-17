import { describe, expect, it } from "vitest"

import type { Expression } from "./sentence-analysis"
import { isDetailMap, pickDetail, toDetail } from "./unit-details"

const sentence = "So like really obscure cases like this, for example, some cameras are just battery powered."

const expression = (patch: Partial<Expression>): Expression => ({
  surface: "obscure cases",
  lemma: "an obscure case",
  pos: "noun",
  type: "collocation",
  sense_zh: "冷门的边缘情况",
  note_zh: "obscure 指“鲜为人知、很少见的”。",
  forms: [],
  example_en: "We don't have time to handle every obscure case.",
  example_zh: "我们没时间处理每一种冷门情况。",
  ...patch,
})

describe("pickDetail", () => {
  const unit = {
    selectedText: "obscure cases",
    lemmaKey: "obscure case",
    lemmaDisplay: null,
    sentenceText: sentence,
    contentSource: "",
  }

  it("takes the expression whose span in the caption is the saved text, with everything the mentor wrote", () => {
    const detail = pickDetail(
      unit,
      [expression({ surface: "battery powered", lemma: "battery-powered", note_zh: "别的" }), expression({})],
      [],
    )
    expect(detail).toEqual({
      lemma: "an obscure case",
      pos: "noun",
      type: "collocation",
      sense_zh: "冷门的边缘情况",
      note_zh: "obscure 指“鲜为人知、很少见的”。",
      example_en: "We don't have time to handle every obscure case.",
      example_zh: "我们没时间处理每一种冷门情况。",
    })
  })

  it("takes the version the card's source names, the analysis when it names none, else the newest reply", () => {
    const fromAnalysis = expression({ note_zh: "解析里的" })
    const older = { id: "r1", expressions: [expression({ note_zh: "第一次追问" })] }
    const newer = { id: "r2", expressions: [expression({ note_zh: "第二次追问" })] }
    expect(pickDetail(unit, [fromAnalysis], [newer, older])?.note_zh).toBe("解析里的")
    expect(pickDetail({ ...unit, contentSource: "r1" }, [fromAnalysis], [newer, older])?.note_zh).toBe("第一次追问")
    expect(pickDetail(unit, [], [newer, older])?.note_zh).toBe("第二次追问")
  })

  it("titles the card with the saved lemma, not the one the source answer gives", () => {
    const renamed = expression({ lemma: "obscure cases (pl.)" })
    expect(pickDetail({ ...unit, lemmaDisplay: "an obscure case" }, [renamed], [])?.lemma).toBe("an obscure case")
  })

  it("matches by lemma when no span equals the saved text", () => {
    const moved = expression({ surface: "obscure", note_zh: "按原形找到" })
    expect(pickDetail(unit, [moved], [])?.note_zh).toBe("按原形找到")
    expect(pickDetail({ ...unit, lemmaKey: null }, [moved], [])).toBeNull()
  })

  it("returns null when nothing the mentor wrote is this expression", () => {
    expect(pickDetail(unit, [expression({ surface: "battery powered", lemma: "battery-powered" })], [])).toBeNull()
    expect(pickDetail(unit, [], [])).toBeNull()
  })
})

describe("isDetailMap", () => {
  it("accepts a map of complete details and refuses anything else", () => {
    const detail = toDetail(expression({}))
    expect(isDetailMap({ u1: detail })).toBe(true)
    expect(isDetailMap({ u1: { ...detail, note_zh: 3 } })).toBe(false)
    expect(isDetailMap([detail])).toBe(false)
    expect(isDetailMap(null)).toBe(false)
  })
})
