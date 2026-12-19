import { readFileSync } from "node:fs"

import { promptText } from "../../shared/language.ts"
import { matchesSchema } from "../../shared/sentence-analysis.ts"

const readShared = name => JSON.parse(readFileSync(new URL(`../../shared/${name}.json`, import.meta.url), "utf8"))

const contract = readShared("sentence-analysis")
const prompts = readShared("sentence-analysis-prompts")

export const PROMPT_VERSION = prompts.version
export const MENTOR_MODEL = prompts.model
export const ANALYZE_SYSTEM = promptText(prompts.analyze.system)
export const ANALYZE_SCHEMA = contract.analyze.schema

export const isAnalysis = value => matchesSchema(value, ANALYZE_SCHEMA)
