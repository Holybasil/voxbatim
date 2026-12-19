export function startSeconds(timestamp) {
  const [h, m, s] = timestamp.split(":").map(Number)
  return Math.floor(h * 3600 + m * 60 + s)
}

export function captionRecords(slug, rows, translations) {
  const seen = new Map()
  return rows.map((row, line) => {
    const n = seen.get(row.text) ?? 0
    seen.set(row.text, n + 1)
    const params = new URLSearchParams({ n: String(n), t: String(startSeconds(row.startTime)) })
    const zh = translations[row.text]
    if (zh) params.set("zh", zh)
    return {
      url: `/${slug}/${line}?${params}`,
      content: row.text,
      language: "en",
      filters: { episode: [slug] },
      sort: { line: String(line).padStart(5, "0") },
    }
  })
}
