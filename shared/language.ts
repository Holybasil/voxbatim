import settings from "./settings.json" with { type: "json" }

const ENGLISH = "en"

const ONLY_FOR = /<<(!?)([a-z]{2,3})\|(.*?)>>/g

export const baseLanguage = (code: string) => new Intl.Locale(code).language

export const languageName = (code: string) => new Intl.DisplayNames([ENGLISH], { type: "language" }).of(code) ?? code

export const translationFile = (code: string) => `index.${code}.json`

export const LEARNER_LANGUAGE: string = settings.language
export const HAS_TRANSLATION = baseLanguage(LEARNER_LANGUAGE) !== ENGLISH
export const IS_CHINESE = baseLanguage(LEARNER_LANGUAGE) === "zh"
export const TRANSLATION_FILE = translationFile(LEARNER_LANGUAGE)

export const promptText = (prompt: string | readonly string[], code: string = LEARNER_LANGUAGE) => {
  const lines = typeof prompt === "string" ? prompt.split("\n") : prompt
  const base = baseLanguage(code)
  return lines
    .flatMap(line => {
      const text = line.replace(ONLY_FOR, (_, negated: string, language: string, part: string) =>
        (language === base) !== (negated === "!") ? part : "",
      )
      return text === "" && line !== "" ? [] : [text]
    })
    .join("\n")
    .replaceAll("{{language}}", languageName(code))
}
