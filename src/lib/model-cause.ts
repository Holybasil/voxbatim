const MODEL_CAUSES = ["credit", "busy", "not-set-up"] as const

export type ModelCause = (typeof MODEL_CAUSES)[number]

export class ModelNotSetUp extends Error {}

const BUSY_TYPES = new Set(["overloaded_error", "rate_limit_error"])

const bodyMessage = (body: unknown) => {
  if (typeof body !== "object" || body === null) return ""
  const inner = (body as { error?: unknown }).error
  if (typeof inner !== "object" || inner === null) return ""
  const message = (inner as { message?: unknown }).message
  return typeof message === "string" ? message : ""
}

export const modelCauseOf = (error: unknown): ModelCause | null => {
  if (error instanceof ModelNotSetUp) return "not-set-up"
  if (typeof error !== "object" || error === null) return null
  const { status, type, error: body } = error as { status?: unknown; type?: unknown; error?: unknown }
  if (type === "billing_error" || status === 402) return "credit"
  if ((status === 400 || type === "invalid_request_error") && /credit balance/i.test(bodyMessage(body))) return "credit"
  if ((typeof type === "string" && BUSY_TYPES.has(type)) || status === 429 || status === 529) return "busy"
  return null
}

export const isModelCause = (value: unknown): value is ModelCause =>
  typeof value === "string" && (MODEL_CAUSES as readonly string[]).includes(value)
