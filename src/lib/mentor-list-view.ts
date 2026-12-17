export const LIST_PAGES = ["episodes", "channels", "channel", "notes", "episode-notes"] as const
export type ListName = (typeof LIST_PAGES)[number]

export const ITEMS_AROUND = 3
export const MAX_LIST_KEYS = 40

export interface ListView {
  state: "shown" | "loading"
  keys: string[]
  from: number
  total: number
}

export interface ListReading {
  name: ListName
  show: string | null
  channelSlug: string | null
  episodeSlug: string | null
  view: ListView
}

export interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

export const isListName = (value: unknown): value is ListName => LIST_PAGES.some(name => name === value)

export const windowAround = (visible: readonly boolean[]): { from: number; to: number } | null => {
  const first = visible.indexOf(true)
  if (first === -1) return null
  const last = visible.lastIndexOf(true)
  const from = Math.max(0, first - ITEMS_AROUND)
  const to = Math.min(visible.length - 1, last + ITEMS_AROUND, from + MAX_LIST_KEYS - 1)
  return { from, to }
}

const overlaps = (a: Box, b: Box) =>
  Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) && Math.min(a.right, b.right) > Math.max(a.left, b.left)

const clipOf = (a: Box, b: Box): Box => ({
  top: Math.max(a.top, b.top),
  bottom: Math.min(a.bottom, b.bottom),
  left: Math.max(a.left, b.left),
  right: Math.min(a.right, b.right),
})

export const listViewOf = (input: {
  name: string | undefined
  state: string | undefined
  show: string | undefined
  channel: string | undefined
  episode?: string | undefined
  listBox: Box
  viewport: Box
  items: readonly { key: string; box: Box }[]
}): ListReading | null => {
  if (!isListName(input.name)) return null
  const named = {
    name: input.name,
    show: input.show ?? null,
    channelSlug: input.channel ?? null,
    episodeSlug: input.episode ?? null,
  }
  if (input.state === "loading") return { ...named, view: { state: "loading", keys: [], from: 0, total: 0 } }
  const clip = clipOf(input.listBox, input.viewport)
  const range = windowAround(input.items.map(item => overlaps(item.box, clip)))
  return {
    ...named,
    view: {
      state: "shown",
      keys: range ? input.items.slice(range.from, range.to + 1).map(item => item.key) : [],
      from: range?.from ?? 0,
      total: input.items.length,
    },
  }
}

const boxOf = (element: Element): Box => {
  const rect = element.getBoundingClientRect()
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

export const readListView = (): ListReading | null => {
  if (typeof document === "undefined") return null
  const list = document.querySelector<HTMLElement>("[data-mentor-list]")
  if (!list) return null
  return listViewOf({
    name: list.dataset.mentorList,
    state: list.dataset.mentorState,
    show: list.dataset.mentorShow,
    channel: list.dataset.mentorChannel,
    episode: list.dataset.mentorEpisode,
    listBox: boxOf(list),
    viewport: { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
    items: [...list.querySelectorAll<HTMLElement>("[data-mentor-item]")].map(item => ({
      key: item.dataset.mentorItem ?? "",
      box: boxOf(item),
    })),
  })
}
