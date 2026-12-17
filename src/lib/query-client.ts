import { QueryClient, isServer } from "@tanstack/react-query"

export const VISIT_START = Date.now()

export const answeredThisVisit = (state: { dataUpdatedAt: number; errorUpdatedAt: number } | undefined) =>
  state !== undefined && Math.max(state.dataUpdatedAt, state.errorUpdatedAt) >= VISIT_START

const makeQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchOnWindowFocus: false },
    },
  })

let browserClient: QueryClient | undefined

export const getQueryClient = () => {
  if (isServer) return makeQueryClient()
  browserClient ??= makeQueryClient()
  return browserClient
}
