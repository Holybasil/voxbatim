import { isRecord } from "../../shared/guards.ts"

export const NOT_SET_UP = "not-set-up"
export const NOT_SET_UP_STATUS = 501

export type Feature = "mentor" | "shadowing"

export interface NotSetUp {
  error: typeof NOT_SET_UP
  feature: Feature
  needs: string[]
}

type Env = Readonly<Record<string, string | undefined>>

const NAMES = new Set(["ANT_KEY", "AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"])

export const setUpNeeds = (feature: Feature, env: Env): string[] => {
  if (feature === "mentor") return env.ANT_KEY ? [] : ["ANT_KEY"]
  if (!env.AZURE_SPEECH_KEY) return ["AZURE_SPEECH_KEY"]
  return env.AZURE_SPEECH_REGION ? [] : ["AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"]
}

export const notSetUpOf = (status: number, body: unknown): NotSetUp | null => {
  if (status !== NOT_SET_UP_STATUS || !isRecord(body) || body.error !== NOT_SET_UP) return null
  const feature = body.feature
  if (feature !== "mentor" && feature !== "shadowing") return null
  const named = Array.isArray(body.needs)
    ? body.needs.filter((name): name is string => typeof name === "string" && NAMES.has(name))
    : []
  return { error: NOT_SET_UP, feature, needs: named.length > 0 ? named : setUpNeeds(feature, {}) }
}

const SUBJECT: Record<Feature, string> = {
  mentor: "The AI mentor needs",
  shadowing: "Shadowing scores need",
}

export const notSetUpText = ({ feature, needs }: Pick<NotSetUp, "feature" | "needs">) =>
  `${SUBJECT[feature]} ${needs.join(" and ")}. See Preparation in the README.`

export const MENTOR_NOT_SET_UP = notSetUpText({ feature: "mentor", needs: setUpNeeds("mentor", {}) })

export const readNotSetUp = async (response: Response): Promise<NotSetUp | null> =>
  response.status === NOT_SET_UP_STATUS ? notSetUpOf(response.status, await response.json().catch(() => null)) : null
