import { HAS_TRANSLATION, LEARNER_LANGUAGE } from "../../shared/language.ts"

const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u

export const isMeaningQuery = (query: string) => NON_LATIN_LETTER.test(query.trim())

export const meaningsLookEnglish = (code: string) => new Intl.Locale(code).maximize().script === "Latn"

export const SEARCH_MEANINGS_TOO = HAS_TRANSLATION && meaningsLookEnglish(LEARNER_LANGUAGE)
