export const WEAKNESSES = ["literal", "confusion", "context", "nuance", "usage", "not_remembered"] as const

export type Weakness = (typeof WEAKNESSES)[number]

export const WEAKNESS_NAMES: Record<Weakness, string> = {
  literal: "Literal interpretation",
  confusion: "Expression confusion",
  context: "Context misinterpretation",
  nuance: "Missed nuance",
  usage: "Usage difficulty",
  not_remembered: "Not remembered yet",
}

export const isWeakness = (value: unknown): value is Weakness =>
  typeof value === "string" && (WEAKNESSES as readonly string[]).includes(value)
