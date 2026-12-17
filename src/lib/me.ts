export const ME_KEY = ["me"] as const

export interface Me {
  sub: string
  email: string
  name: string
  picture: string
}

export type MeState = { status: "unknown" } | { status: "signed-out" } | { status: "signed-in"; me: Me }

export const isMe = (value: unknown): value is Me => {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.sub === "string" &&
    record.sub !== "" &&
    typeof record.email === "string" &&
    typeof record.name === "string" &&
    typeof record.picture === "string"
  )
}

export const meStateOf = (data: Me | null | undefined): MeState =>
  data === undefined
    ? { status: "unknown" }
    : data === null
      ? { status: "signed-out" }
      : { status: "signed-in", me: data }

export const accountOf = (state: MeState): string | null =>
  state.status === "signed-in" ? state.me.sub : state.status === "signed-out" ? "" : null

export const accountChanged = (stored: string | null, current: string | null) =>
  current !== null && stored !== null && stored !== current
