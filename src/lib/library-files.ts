import fs from "fs"
import Papa from "papaparse"
import path from "path"
import "server-only"

import { TRANSLATION_FILE } from "../../shared/language.ts"
import type { ListedEpisode } from "./mentor-list-page"

const ROOT = path.join(process.cwd(), "public", "podcast-folder")

const readText = (file: string) => fs.promises.readFile(path.join(ROOT, file), "utf-8")

const readLines = async (slug: string) => {
  const parsed = Papa.parse<string[]>(await readText(`${slug}/index.csv`), { delimiter: ";", skipEmptyLines: true })
  return parsed.data.slice(1).flatMap(row => (typeof row[2] === "string" && row[2] !== "" ? [row[2]] : []))
}

const readTranslations = async (slug: string): Promise<Record<string, string>> =>
  readText(`${slug}/${TRANSLATION_FILE}`)
    .then(text => JSON.parse(text)?.translations ?? {})
    .catch(() => ({}))

export interface LibraryFiles {
  translationOf: (slug: string, text: string) => string | null
  episodeName: (slug: string) => string | null
  sentenceExists: (slug: string, text: string) => boolean
  linesOf: (slug: string) => readonly string[] | null
  episodes: readonly ListedEpisode[]
}

const build = async (): Promise<LibraryFiles> => {
  const list = JSON.parse(await readText("index.json")) as ListedEpisode[]
  const lines = new Map<string, Set<string>>()
  const ordered = new Map<string, string[]>()
  const translations = new Map<string, Record<string, string>>()
  const names = new Map<string, string>()
  await Promise.all(
    list.map(async ({ slug, name }) => {
      const [episodeLines, zh] = await Promise.all([readLines(slug), readTranslations(slug)])
      lines.set(slug, new Set(episodeLines))
      ordered.set(slug, episodeLines)
      translations.set(slug, zh)
      names.set(slug, name)
    }),
  )
  return {
    translationOf: (slug, text) => translations.get(slug)?.[text] ?? null,
    episodeName: slug => names.get(slug) ?? null,
    sentenceExists: (slug, text) => lines.get(slug)?.has(text) ?? false,
    linesOf: slug => ordered.get(slug) ?? null,
    episodes: list,
  }
}

let cached: Promise<LibraryFiles> | null = null

export const loadLibrary = () => {
  if (process.env.NODE_ENV === "development") cached = null
  cached ??= build().catch(error => {
    cached = null
    throw error
  })
  return cached
}
