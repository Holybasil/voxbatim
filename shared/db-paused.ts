const QUOTA = ["exceeded the data transfer quota", "exceeded the compute time quota"]
const OUT_OF_COMPUTE = "53000"

export const isPausedError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false
  const { message, code } = error as { message?: unknown; code?: unknown }
  if (code === OUT_OF_COMPUTE) return true
  if (typeof message !== "string") return false
  return message.includes("HTTP status 402") || QUOTA.some(sentence => message.includes(sentence))
}
