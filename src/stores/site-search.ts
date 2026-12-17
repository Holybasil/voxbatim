import { create } from "zustand"

import { flushSync } from "react-dom"

export const SEARCH_INPUT_ID = "site-search-input"

export type SearchColumn = "left" | "right"

type SearchGroup = "expressions" | "channels"

interface SearchView {
  query: string
  blocks: string[]
  expressions: boolean
  channels: boolean
}

const freshView = (query: string): SearchView => ({ query, blocks: [], expressions: false, channels: false })

interface SiteSearchState {
  open: boolean
  query: string
  trigger: HTMLElement | null
  view: SearchView
  setQuery: (query: string) => void
  close: () => void
}

export const useSiteSearch = create<SiteSearchState>(set => ({
  open: false,
  query: "",
  trigger: null,
  view: freshView(""),
  setQuery: query => set({ query }),
  close: () => set({ open: false }),
}))

const viewFor = (query: string) => {
  const { view } = useSiteSearch.getState()
  return view.query === query ? view : freshView(query)
}

export const expandBlock = (query: string, slug: string) => {
  const view = viewFor(query)
  if (!view.blocks.includes(slug)) useSiteSearch.setState({ view: { ...view, blocks: [...view.blocks, slug] } })
}

export const collapseBlock = (query: string, slug: string) => {
  const view = viewFor(query)
  if (view.blocks.includes(slug))
    useSiteSearch.setState({ view: { ...view, blocks: view.blocks.filter(block => block !== slug) } })
}

export const setGroupOpen = (query: string, group: SearchGroup, open: boolean) =>
  useSiteSearch.setState({ view: { ...viewFor(query), [group]: open } })

let scrolled: { query: string; left: number; right: number } = { query: "", left: 0, right: 0 }

export const rememberScroll = (query: string, column: SearchColumn, top: number) => {
  if (scrolled.query !== query) scrolled = { query, left: 0, right: 0 }
  scrolled[column] = top
}

export const recalledScroll = (query: string, column: SearchColumn) => (scrolled.query === query ? scrolled[column] : 0)

export const useSearchView = (query: string) => {
  const view = useSiteSearch(state => state.view)
  return view.query === query ? view : freshView(query)
}

export const openSearch = (trigger: HTMLElement) => {
  flushSync(() => useSiteSearch.setState({ open: true, trigger }))
  const input = document.getElementById(SEARCH_INPUT_ID)
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.setSelectionRange(0, input.value.length)
}
