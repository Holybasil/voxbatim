import { describe, expect, it } from "vitest"

import { MENTOR_NOT_SET_UP, notSetUpOf, notSetUpText, readNotSetUp, setUpNeeds } from "./not-set-up"

describe("setUpNeeds", () => {
  it("asks the mentor for ANT_KEY only when it is missing or empty", () => {
    expect(setUpNeeds("mentor", {})).toEqual(["ANT_KEY"])
    expect(setUpNeeds("mentor", { ANT_KEY: "" })).toEqual(["ANT_KEY"])
    expect(setUpNeeds("mentor", { ANT_KEY: "anything" })).toEqual([])
  })

  it("names only the Azure key while the key is missing, whatever the region", () => {
    expect(setUpNeeds("shadowing", {})).toEqual(["AZURE_SPEECH_KEY"])
    expect(setUpNeeds("shadowing", { AZURE_SPEECH_REGION: "eastus" })).toEqual(["AZURE_SPEECH_KEY"])
  })

  it("names both Azure variables when the key is there and the region is not", () => {
    expect(setUpNeeds("shadowing", { AZURE_SPEECH_KEY: "anything" })).toEqual([
      "AZURE_SPEECH_KEY",
      "AZURE_SPEECH_REGION",
    ])
    expect(setUpNeeds("shadowing", { AZURE_SPEECH_KEY: "anything", AZURE_SPEECH_REGION: "eastus" })).toEqual([])
  })

  it("never reads a variable of the other feature", () => {
    expect(setUpNeeds("mentor", { AZURE_SPEECH_KEY: "a", AZURE_SPEECH_REGION: "b" })).toEqual(["ANT_KEY"])
    expect(setUpNeeds("shadowing", { ANT_KEY: "a" })).toEqual(["AZURE_SPEECH_KEY"])
  })
})

describe("notSetUpText", () => {
  it("says what the mentor needs and where to read how", () => {
    expect(MENTOR_NOT_SET_UP).toBe("The AI mentor needs ANT_KEY. See Preparation in the README.")
  })

  it("says what shadowing needs, with both names when only the region is missing", () => {
    expect(notSetUpText({ feature: "shadowing", needs: ["AZURE_SPEECH_KEY"] })).toBe(
      "Shadowing scores need AZURE_SPEECH_KEY. See Preparation in the README.",
    )
    expect(notSetUpText({ feature: "shadowing", needs: ["AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"] })).toBe(
      "Shadowing scores need AZURE_SPEECH_KEY and AZURE_SPEECH_REGION. See Preparation in the README.",
    )
  })
})

describe("notSetUpOf", () => {
  const body = { error: "not-set-up", feature: "shadowing", needs: ["AZURE_SPEECH_KEY"] }

  it("reads a 501 not-set-up answer", () => {
    expect(notSetUpOf(501, body)).toEqual(body)
  })

  it("ignores any other status or error", () => {
    expect(notSetUpOf(502, body)).toBeNull()
    expect(notSetUpOf(501, { ...body, error: "assessment failed" })).toBeNull()
    expect(notSetUpOf(501, { ...body, feature: "push" })).toBeNull()
    expect(notSetUpOf(501, null)).toBeNull()
    expect(notSetUpOf(501, "not-set-up")).toBeNull()
  })

  it("keeps only the variable names it knows, falling back to the feature's own", () => {
    expect(notSetUpOf(501, { ...body, needs: ["AZURE_SPEECH_KEY", "sk-secret", 3] })?.needs).toEqual([
      "AZURE_SPEECH_KEY",
    ])
    expect(notSetUpOf(501, { error: "not-set-up", feature: "mentor", needs: ["<b>"] })?.needs).toEqual(["ANT_KEY"])
    expect(notSetUpOf(501, { error: "not-set-up", feature: "mentor" })?.needs).toEqual(["ANT_KEY"])
  })
})

describe("readNotSetUp", () => {
  it("reads the body of a 501 only", async () => {
    const answer = { error: "not-set-up", feature: "mentor", needs: ["ANT_KEY"] }
    expect(await readNotSetUp(Response.json(answer, { status: 501 }))).toEqual(answer)
    expect(await readNotSetUp(Response.json(answer, { status: 502 }))).toBeNull()
    expect(await readNotSetUp(new Response("not json", { status: 501 }))).toBeNull()
  })
})
