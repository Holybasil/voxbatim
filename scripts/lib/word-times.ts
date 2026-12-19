function occurrenceCounts(rows) {
  const counts = new Map()
  for (const row of rows) counts.set(row.text, (counts.get(row.text) ?? 0) + 1)
  return counts
}

function occurrenceIndices(rows) {
  const seen = new Map()
  return rows.map(({ text }) => {
    const k = seen.get(text) ?? 0
    seen.set(text, k + 1)
    return k
  })
}

export function offsetsByRow(rows, file) {
  const counts = occurrenceCounts(rows)
  const occurrence = occurrenceIndices(rows)
  return rows.map(({ text }, i) => {
    if (counts.get(text) === 1) return file?.words?.[text] ?? null
    const repeats = file?.repeats?.[text]
    return repeats?.length === counts.get(text) ? (repeats[occurrence[i]] ?? null) : null
  })
}

export function appleByRow(rows, file) {
  const counts = occurrenceCounts(rows)
  const occurrence = occurrenceIndices(rows)
  const offsets = offsetsByRow(rows, file)
  return rows.map(({ text }, i) => {
    const mark = file?.apple?.[text]
    if (!offsets[i] || mark === undefined) return false
    return counts.get(text) === 1 ? mark === true : Array.isArray(mark) && mark.includes(occurrence[i])
  })
}

export function wordTimesFile(rows, perRow, rest, fromApple) {
  if (!Array.isArray(fromApple) || fromApple.length !== rows.length)
    throw new Error("wordTimesFile needs one Apple mark per row")
  const meta = { ...rest }
  delete meta.words
  delete meta.repeats
  delete meta.apple
  const counts = occurrenceCounts(rows)
  const occurrence = occurrenceIndices(rows)
  const words = {}
  const repeats: Record<string, (number[] | null)[]> = {}
  const apple = {}
  rows.forEach(({ text }, i) => {
    const offsets = perRow[i] ?? null
    const once = counts.get(text) === 1
    if (once) {
      if (offsets) words[text] = offsets
    } else (repeats[text] ??= []).push(offsets)
    if (offsets && fromApple[i]) {
      if (once) apple[text] = true
      else (apple[text] ??= []).push(occurrence[i])
    }
  })
  for (const [text, list] of Object.entries(repeats)) if (!list.some(Boolean)) delete repeats[text]
  return {
    ...meta,
    words,
    ...(Object.keys(repeats).length ? { repeats } : {}),
    ...(Object.keys(apple).length ? { apple } : {}),
  }
}

export function withWords(file, words, apple) {
  const out = { ...file, words }
  delete out.apple
  return apple && Object.keys(apple).length ? { ...out, apple } : out
}
