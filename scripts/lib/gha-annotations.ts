const MAX_PER_LEVEL = 10

const escapeData = (text: unknown) =>
  String(text).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")

const escapeProperty = (text: unknown) => escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C")

/**
 * @returns workflow commands, one per distinct message, errors first
 */
export function annotationLines(title: string, notes: { level: string; message: string }[]): string[] {
  const counts = new Map<string, number>()
  for (const { level, message } of notes) {
    const key = `${level}\u0000${message}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const lines: string[] = []
  for (const level of ["error", "warning"]) {
    const ofLevel = [...counts].filter(([key]) => key.startsWith(`${level}\u0000`))
    const shown = ofLevel.slice(0, MAX_PER_LEVEL - (ofLevel.length > MAX_PER_LEVEL ? 1 : 0))
    for (const [key, n] of shown) {
      const message = key.slice(level.length + 1)
      lines.push(`::${level} title=${escapeProperty(title)}::${escapeData(n > 1 ? `${message} (${n}×)` : message)}`)
    }
    if (shown.length < ofLevel.length)
      lines.push(`::${level} title=${escapeProperty(title)}::${ofLevel.length - shown.length} more, see the log`)
  }
  return lines
}
