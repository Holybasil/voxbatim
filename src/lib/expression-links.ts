import { isRecord } from "../../shared/guards.ts"

export const RELATIONS = ["near", "related", "confusable", "contrast"] as const

export type Relation = (typeof RELATIONS)[number]

export interface ExpressionLink {
  a: string
  b: string
  relation: Relation
  noteForA: string | null
  noteForB: string | null
  rankForA: number | null
  rankForB: number | null
}

export interface LinkMap {
  links: ExpressionLink[]
}

export const EMPTY_LINK_MAP: LinkMap = { links: [] }

export const isRelation = (value: unknown): value is Relation => RELATIONS.some(relation => relation === value)

const isNullable = (value: unknown, type: "string" | "number") => value === null || typeof value === type

const isLink = (value: unknown): value is ExpressionLink =>
  isRecord(value) &&
  typeof value.a === "string" &&
  typeof value.b === "string" &&
  isRelation(value.relation) &&
  isNullable(value.noteForA, "string") &&
  isNullable(value.noteForB, "string") &&
  isNullable(value.rankForA, "number") &&
  isNullable(value.rankForB, "number")

export const isLinkMap = (value: unknown): value is LinkMap =>
  isRecord(value) && Array.isArray(value.links) && value.links.every(isLink)
