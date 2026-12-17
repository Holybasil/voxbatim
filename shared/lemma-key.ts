const PLACEHOLDERS = new Set([
  "sb",
  "sth",
  "sb's",
  "sth's",
  "someone",
  "somebody",
  "something",
  "someone's",
  "somebody's",
  "one's",
  "adj",
])

const ARTICLES = new Set(["a", "an", "the"])

export const lemmaKey = (lemma: string) =>
  lemma
    .normalize("NFKC")
    .replace(/[‘’ʼ`]/g, "'")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}'\- ]+/gu, " ")
    .split(/\s+/)
    .map(token => token.replace(/^['-]+|['-]+$/g, ""))
    .filter(token => token !== "" && !PLACEHOLDERS.has(token))
    .filter((token, at, tokens) => at > 0 || tokens.length === 1 || !ARTICLES.has(token))
    .join(" ")
