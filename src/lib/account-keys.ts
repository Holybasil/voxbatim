import type { Query } from "@tanstack/react-query"

import { ME_KEY } from "./me"
import { isConfirmedPull } from "./pull"

export const PROGRESS_KEY = ["progress"] as const
export const COMPLETIONS_KEY = ["completions"] as const
export const UNITS_KEY = ["units"] as const
export const LINKS_KEY = ["links"] as const
export const UNIT_DETAILS_KEY = ["unit-details"] as const
export const NOTES_KEY = ["notes"] as const
export const LISTENING_KEY = ["listening"] as const

const PERSISTED: ReadonlySet<string> = new Set([PROGRESS_KEY[0], COMPLETIONS_KEY[0]])

export const shouldPersistQuery = (query: Pick<Query, "queryKey" | "state">) =>
  query.state.status === "success" &&
  ((query.queryKey[0] === ME_KEY[0] && query.state.data !== null) ||
    (PERSISTED.has(String(query.queryKey[0])) && isConfirmedPull(query.state.data)))
