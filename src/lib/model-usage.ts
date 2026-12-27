export type ModelKind = "analysis" | "ask" | "chat" | "practice" | "grade" | "sense" | "summary"

export interface UsageRow {
  kind: ModelKind
  model: string
  stopReason: string | null
  inputTokens: number
  outputTokens: number | null
  cacheWriteTokens: number
  cacheReadTokens: number
  setupMs?: number | null
  firstTextMs?: number | null
  firstVisibleMs?: number | null
}

interface AnsweredMessage {
  model: string
  stop_reason: string | null
  usage: {
    input_tokens: number
    output_tokens: number
    cache_creation_input_tokens?: number | null
    cache_read_input_tokens?: number | null
  }
}

export const usageRow = (kind: ModelKind, message: AnsweredMessage): UsageRow => ({
  kind,
  model: message.model,
  stopReason: message.stop_reason,
  inputTokens: message.usage.input_tokens,
  outputTokens: message.usage.output_tokens,
  cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
  cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
})

export const failedUsageRow = (kind: ModelKind, partial: AnsweredMessage, stopped = false): UsageRow => ({
  ...usageRow(kind, partial),
  stopReason: stopped ? "stopped" : "error",
  outputTokens: null,
})
