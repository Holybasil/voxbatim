import assert from "node:assert/strict"
import { test } from "node:test"

import { baseLanguage, languageName, promptText, translationFile } from "./language.ts"

test("a language is named in English from its code", () => {
  assert.equal(languageName("zh"), "Chinese")
  assert.equal(languageName("ja"), "Japanese")
  assert.equal(languageName("pt-BR"), "Brazilian Portuguese")
})

test("a prompt names the learner's language and keeps only the parts meant for it", () => {
  const lines = ["Write {{language}}<<zh|, full width>>.", "", "<<!en|Translate it.>>", "<<en|Leave it empty.>>"]
  assert.equal(promptText(lines, "zh"), "Write Chinese, full width.\n\nTranslate it.")
  assert.equal(promptText(lines, "ja"), "Write Japanese.\n\nTranslate it.")
  assert.equal(promptText(lines, "en"), "Write English.\n\nLeave it empty.")
})

test("a region counts as its language and keeps its own name", () => {
  assert.equal(baseLanguage("zh-TW"), "zh")
  assert.equal(promptText(["{{language}}<<zh|!>>"], "zh-TW"), "Chinese (Taiwan)!")
})

test("each language has its own translation file", () => {
  assert.equal(translationFile("zh"), "index.zh.json")
  assert.equal(translationFile("ja"), "index.ja.json")
})
