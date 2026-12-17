import "server-only"

import { type Feature, NOT_SET_UP, NOT_SET_UP_STATUS, type NotSetUp, setUpNeeds } from "./not-set-up"

export const isSetUp = (feature: Feature) => setUpNeeds(feature, process.env).length === 0

export const refuseNotSetUp = (feature: Feature): Response | null => {
  const needs = setUpNeeds(feature, process.env)
  if (needs.length === 0) return null
  return Response.json({ error: NOT_SET_UP, feature, needs } satisfies NotSetUp, { status: NOT_SET_UP_STATUS })
}
