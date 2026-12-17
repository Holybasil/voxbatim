import { DEFAULTS, endsSentence, timestampToSeconds } from "./vtt-to-sentences.mjs"

export function groupIntoSentences(rows) {
  const groups = []
  let current = []
  rows.forEach((row, i) => {
    current.push(row)
    if (endsSentence(row.text, rows[i + 1]?.text)) {
      groups.push(current)
      current = []
    }
  })
  if (current.length) groups.push(current)
  return groups
}

const joinedText = group => group.map(r => r.text).join(" ")

const withinForcedBreak = (group, { maxChars, maxSeconds } = DEFAULTS) =>
  joinedText(group).length <= maxChars &&
  timestampToSeconds(group.at(-1).endTime) - timestampToSeconds(group[0].startTime) <= maxSeconds

export function mergedWordTimes(group, groupOffsets) {
  const first = timestampToSeconds(group[0].startTime)
  const merged = []
  for (const [k, row] of group.entries()) {
    const offsets = groupOffsets[k]
    if (!offsets) return null
    const shift = Math.round((timestampToSeconds(row.startTime) - first) * 1000)
    merged.push(...offsets.map(offset => offset + shift))
  }
  return merged
}

export function planResplit(rows, perRow = rows.map(() => null), fromApple = rows.map(() => false)) {
  const next = []
  const offsets = []
  const apple = []
  const changes = []
  const kept = []

  let at = 0
  for (const group of groupIntoSentences(rows)) {
    const groupOffsets = perRow.slice(at, at + group.length)
    const groupApple = fromApple.slice(at, at + group.length)
    at += group.length
    if (group.length === 1 || !withinForcedBreak(group)) {
      next.push(...group)
      offsets.push(...groupOffsets)
      apple.push(...groupApple)
      if (group.length > 1) kept.push(group)
      continue
    }
    const merged = { startTime: group[0].startTime, endTime: group.at(-1).endTime, text: joinedText(group) }
    next.push(merged)
    offsets.push(mergedWordTimes(group, groupOffsets))
    apple.push(groupApple.some(Boolean))
    changes.push({ before: group, after: merged })
  }

  return { next, changes, kept, offsets, apple }
}
