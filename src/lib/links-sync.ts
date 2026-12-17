import { queryOptions, useQuery } from "@tanstack/react-query"

import { LINKS_KEY } from "./account-keys"
import { type LinkMap, isLinkMap } from "./expression-links"
import { Unreachable, request } from "./pull"

export const linksQuery = queryOptions<LinkMap>({
  queryKey: LINKS_KEY,
  queryFn: async () => {
    const value = await request("/api/links")
    if (!isLinkMap(value)) throw new Unreachable()
    return value
  },
})

export const useLinks = () => useQuery(linksQuery)
