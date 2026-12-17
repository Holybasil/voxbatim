import fs from "fs"
import path from "path"
import "server-only"

const LIST = path.join(process.cwd(), "public", "podcast-folder", "index.json")

let cached: Promise<Map<string, string>> | null = null

export const loadEpisodeNames = () => {
  if (process.env.NODE_ENV === "development") cached = null
  cached ??= fs.promises
    .readFile(LIST, "utf-8")
    .then(text => new Map((JSON.parse(text) as { slug: string; name: string }[]).map(({ slug, name }) => [slug, name])))
    .catch(error => {
      cached = null
      throw error
    })
  return cached
}
