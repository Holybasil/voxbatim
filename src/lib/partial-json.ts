const closersFor = (text: string): string | null => {
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === "{") stack.push("}")
    else if (char === "[") stack.push("]")
    else if (char === "}" || char === "]") {
      if (stack.pop() !== char) return null
    }
  }
  return (inString ? '"' : "") + stack.reverse().join("")
}

const MAX_TRIM = 64

export const parsePartialJson = (text: string): unknown => {
  for (let end = text.length; end > 0 && text.length - end <= MAX_TRIM; end--) {
    const head = text.slice(0, end)
    if (head.endsWith("\\")) continue
    const closers = closersFor(head)
    if (closers === null) return undefined
    try {
      return JSON.parse(head + closers)
    } catch {}
  }
  return undefined
}
