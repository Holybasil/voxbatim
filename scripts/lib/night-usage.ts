export const PRICE = { input: 1, read: 0.05, write1h: 2, write5m: 1.25, output: 5 }

type UsageSum = { input: number; read: number; write1h: number; write5m: number; output: number }

export const weighted = (t: UsageSum) =>
  t.input * PRICE.input +
  t.read * PRICE.read +
  t.write1h * PRICE.write1h +
  t.write5m * PRICE.write5m +
  t.output * PRICE.output

export function sumUsage(entries) {
  const byId = new Map()
  for (const e of entries)
    if (e.type === "assistant" && e.message?.id && e.message.usage) byId.set(e.message.id, e.message.usage)
  const sum = { turns: byId.size, input: 0, read: 0, write1h: 0, write5m: 0, output: 0 }
  for (const u of byId.values()) {
    sum.input += u.input_tokens ?? 0
    sum.read += u.cache_read_input_tokens ?? 0
    if (u.cache_creation) {
      sum.write1h += u.cache_creation.ephemeral_1h_input_tokens ?? 0
      sum.write5m += u.cache_creation.ephemeral_5m_input_tokens ?? 0
    } else sum.write5m += u.cache_creation_input_tokens ?? 0
    sum.output += u.output_tokens ?? 0
  }
  return { ...sum, weighted: weighted(sum) }
}

export function askWaits(entries) {
  const asked = new Map<string, number>()
  const waits: { askedAt: number; answeredAt: number; seconds: number }[] = []
  const answered = new Set<string>()
  for (const e of entries) {
    const at = Date.parse(e.timestamp)
    if (!Number.isFinite(at)) continue
    for (const block of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (block.type === "tool_use" && block.name === "AskUserQuestion" && !asked.has(block.id)) asked.set(block.id, at)
      if (block.type === "tool_result" && asked.has(block.tool_use_id) && !answered.has(block.tool_use_id)) {
        answered.add(block.tool_use_id)
        const askedAt = asked.get(block.tool_use_id)!
        waits.push({ askedAt, answeredAt: at, seconds: (at - askedAt) / 1000 })
      }
    }
  }
  return waits
}

export function episodeTime(waits: { askedAt: number; answeredAt: number; seconds: number }[]) {
  if (waits.length < 2) return null
  const start = waits[0].answeredAt
  const end = waits.at(-1)!.askedAt
  const between = waits.slice(1, -1).reduce((s, w) => s + w.seconds, 0)
  return (end - start) / 1000 - between
}
