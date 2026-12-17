export const slugifyChannel = (publisher: string | undefined): string => {
  if (typeof publisher !== "string") return ""
  return publisher
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}
