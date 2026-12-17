import "server-only"

import { promptText } from "../../shared/language.ts"
import review from "../../shared/review-prompts.json"
import analysis from "../../shared/sentence-analysis-prompts.json"

export const PROMPT_VERSION = analysis.version
export const MENTOR_MODEL = analysis.model
export const ANALYZE_SYSTEM = promptText(analysis.analyze.system)
export const ASK_SYSTEM = promptText(analysis.ask.system)

export const REVIEW_PROMPT_VERSION = review.version
export const GRADE_SYSTEM = promptText(review.grade.system)
export const SENSE_SYSTEM = promptText(review.sense.system)
export const SUMMARY_SYSTEM = promptText(review.summary.system)
