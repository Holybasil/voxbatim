import { queryOptions, useQuery } from "@tanstack/react-query"

import { UNIT_DETAILS_KEY } from "./account-keys"
import { Unreachable, request } from "./pull"
import { type ExpressionDetail, isDetailMap } from "./unit-details"

export const unitDetailsQuery = queryOptions<Record<string, ExpressionDetail>>({
  queryKey: UNIT_DETAILS_KEY,
  queryFn: async () => {
    const value = await request("/api/units/details")
    if (!isDetailMap(value)) throw new Unreachable()
    return value
  },
})

export const useUnitDetails = () => useQuery(unitDetailsQuery)
