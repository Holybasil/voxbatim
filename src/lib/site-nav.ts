import { withoutTrailingSlash } from "./records-route"

export type TabId = "home" | "episodes" | "channels" | "notes" | "review" | "records"

export interface Tab {
  id: TabId
  href: string
  label: string
}

export const TABS: readonly Tab[] = [
  { id: "home", href: "/", label: "Home" },
  { id: "episodes", href: "/episodes", label: "Episodes" },
  { id: "channels", href: "/channels", label: "Channels" },
  { id: "notes", href: "/notes", label: "Notes" },
  { id: "review", href: "/review", label: "Review" },
  { id: "records", href: "/records", label: "Records" },
]

export const PHONE_TABS: readonly TabId[] = ["home", "notes", "review", "records"]

const SIGNED_OUT_TABS: ReadonlySet<TabId> = new Set(["home", "episodes", "channels"])

const SIGNED_IN_TABS: ReadonlySet<TabId> = new Set(["home", "notes", "review", "records"])

export const tabsFor = (signedOut: boolean): readonly Tab[] =>
  TABS.filter(tab => (signedOut ? SIGNED_OUT_TABS : SIGNED_IN_TABS).has(tab.id))

export interface BackLink {
  href: string
  label: string
}

export interface NavPlace {
  tab: TabId | null
  phoneTab: TabId | null
  wideBack: BackLink | null
  phoneBack: BackLink | null
}

const HOME: BackLink = { href: "/", label: "Home" }
const ALL_CHANNELS: BackLink = { href: "/channels", label: "All channels" }
const ALL_NOTES: BackLink = { href: "/notes", label: "All notes" }

const NOWHERE: NavPlace = { tab: null, phoneTab: null, wideBack: null, phoneBack: null }

export const navFor = (pathname: string, signedOut = false): NavPlace => {
  const path = withoutTrailingSlash(pathname)
  if (path === "/") return { tab: "home", phoneTab: "home", wideBack: null, phoneBack: null }
  if (path === "/episodes")
    return signedOut
      ? { tab: "episodes", phoneTab: "home", wideBack: null, phoneBack: HOME }
      : { tab: "home", phoneTab: "home", wideBack: HOME, phoneBack: HOME }
  if (path === "/channels")
    return signedOut
      ? { tab: "channels", phoneTab: "home", wideBack: null, phoneBack: HOME }
      : { tab: "home", phoneTab: "home", wideBack: HOME, phoneBack: HOME }
  if (/^\/channels\/[^/]+$/.test(path))
    return {
      tab: signedOut ? "channels" : "home",
      phoneTab: "home",
      wideBack: ALL_CHANNELS,
      phoneBack: ALL_CHANNELS,
    }
  if (path === "/notes") return { tab: "notes", phoneTab: "notes", wideBack: null, phoneBack: null }
  if (/^\/notes\/[^/]+$/.test(path))
    return { tab: "notes", phoneTab: "notes", wideBack: ALL_NOTES, phoneBack: ALL_NOTES }
  if (path === "/review") return { tab: "review", phoneTab: "review", wideBack: null, phoneBack: null }
  if (path === "/records" || path.startsWith("/records/"))
    return { tab: "records", phoneTab: "records", wideBack: null, phoneBack: null }
  return NOWHERE
}
