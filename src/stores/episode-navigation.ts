import { create } from "zustand"

interface Target {
  pathname: string
  search: string
}

interface EpisodeNavigationState {
  target: Target | null
  pending: boolean
}

export const useEpisodeNavigation = create<EpisodeNavigationState>(() => ({ target: null, pending: false }))

export const startEpisodeNavigation = (href: string) => {
  const url = new URL(href, window.location.href)
  useEpisodeNavigation.setState({
    target: { pathname: url.pathname, search: url.search },
    pending: url.pathname !== window.location.pathname,
  })
}

export const settleEpisodeNavigation = (pathname: string) =>
  useEpisodeNavigation.setState(state => ({
    pending: false,
    target: state.target?.pathname === pathname ? state.target : null,
  }))

export const arrivalSearch = (pathname: string) => {
  const { target } = useEpisodeNavigation.getState()
  if (target?.pathname === pathname) return target.search
  return window.location.pathname === pathname ? window.location.search : ""
}
