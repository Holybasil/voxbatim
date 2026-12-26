"use client"

import clsx from "clsx"
import { ListChevronsDownUp, ListChevronsUpDown } from "lucide-react"
import { usePathname } from "next/navigation"

import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef } from "react"

import { usePausedLine } from "@/components/PausedState"
import { Button } from "@/components/ui/button"
import { DRAG_SCROLLS } from "@/hooks/use-hold-page-drag"
import type { Channel, EpisodeListEntry } from "@/lib/channels"
import { isMeaningQuery } from "@/lib/meaning-query"
import type { PullView } from "@/lib/pull"
import { rememberRecent } from "@/lib/recent-searches"
import { signInHref } from "@/lib/sign-in-href"
import {
  GROUP_PREVIEW,
  type LibraryIndex,
  buildExpressionIndex,
  buildLibraryIndex,
  searchExpressions,
  searchLibrary,
} from "@/lib/site-search"
import type { Unit } from "@/lib/units-store"
import { pullUnits } from "@/lib/units-sync"
import { recalledScroll, rememberScroll, setGroupOpen, useSearchView } from "@/stores/site-search"

import EpisodesColumn, { EmptyNote, useEpisodesColumn } from "./EpisodesColumn"
import { ChannelRow, ExpressionRow, GroupTitle, RowSkeleton } from "./Rows"

const Group = <T,>({
  title,
  items,
  render,
  note,
  expanded,
  onToggle,
  className,
}: {
  title: string
  items: T[]
  render: (item: T) => ReactNode
  note?: ReactNode
  expanded: boolean
  onToggle: (open: boolean) => void
  className?: string
}) => {
  if (!note && !items.length) return null
  const shown = expanded ? items : items.slice(0, GROUP_PREVIEW)
  const kind = title.toLowerCase()

  return (
    <section data-search-content="" aria-label={title} className={clsx("pb-3", className)}>
      <div className="flex h-8 items-center justify-between px-2 pb-1">
        <div className="flex items-center gap-2">
          <GroupTitle>{title}</GroupTitle>
          {!note && <span className="font-num text-label text-fg-muted">{items.length}</span>}
        </div>
        {!note && items.length > GROUP_PREVIEW && (
          <Button
            variant="icon"
            size="sm"
            aria-label={expanded ? `Show fewer ${kind}` : `Show all ${kind}`}
            className="-my-1 shrink-0"
            onPointerDown={event => event.preventDefault()}
            onClick={() => onToggle(!expanded)}
          >
            {expanded ? (
              <ListChevronsDownUp aria-hidden="true"></ListChevronsDownUp>
            ) : (
              <ListChevronsUpDown aria-hidden="true"></ListChevronsUpDown>
            )}
          </Button>
        )}
      </div>
      {note ?? (
        <ul>
          {shown.map((item, index) => (
            <li key={index}>{render(item)}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

const Note = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-3 px-2 pb-3 text-meta text-fg-muted">{children}</div>
)

const libraries = new WeakMap<EpisodeListEntry[], LibraryIndex>()

const libraryOf = (list: EpisodeListEntry[], channels: Channel[]) => {
  const built = libraries.get(list) ?? buildLibraryIndex(list, channels)
  libraries.set(list, built)
  return built
}

const Results = ({
  query,
  settledQuery,
  list,
  allChannels,
  names,
  units,
  sub,
  outerRef,
  onPick,
}: {
  query: string
  settledQuery: string
  list: EpisodeListEntry[]
  allChannels: Channel[]
  names: Map<string, string>
  units: PullView<Unit>
  sub: string | null
  outerRef: RefObject<HTMLDivElement | null>
  onPick: () => void
}) => {
  const pathname = usePathname()
  const term = query.trim()
  const byMeaning = isMeaningQuery(term)
  const view = useSearchView(term)
  const pausedLine = usePausedLine("your collection can’t be shown")
  const library = useMemo(() => libraryOf(list, allChannels), [list, allChannels])
  const expressionIndex = useMemo(() => buildExpressionIndex([...units.rows]), [units.rows])
  const { channels } = useMemo(() => searchLibrary(library, query), [library, query])
  const titleHits = useMemo(() => searchLibrary(library, settledQuery).episodes, [library, settledQuery])
  const expressions = useMemo(
    () => (units.reach === "ok" ? searchExpressions(expressionIndex, query) : []),
    [expressionIndex, query, units.reach],
  )
  const column = useEpisodesColumn({ query, settledQuery, titleHits, list, enabled: !isMeaningQuery(settledQuery) })
  const left = useRef<HTMLDivElement | null>(null)
  const right = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const top = recalledScroll(term, "left")
    if (outerRef.current) outerRef.current.scrollTop = top
    if (left.current) left.current.scrollTop = top
  }, [term, outerRef])

  const settledTerm = settledQuery.trim()
  useLayoutEffect(() => {
    if (right.current) right.current.scrollTop = recalledScroll(settledTerm, "right")
  }, [settledTerm])

  const expressionNote =
    units.reach === "signed-out" ? (
      <Note>
        Sign in to search your collection.
        <Button render={<a href={signInHref(pathname)} onClick={onPick} />} size="sm">
          Sign in
        </Button>
      </Note>
    ) : units.reach === "paused" ? (
      <Note>{pausedLine}</Note>
    ) : units.reach === "unreachable" ? (
      <Note>
        Couldn’t load your collection.
        <Button size="sm" onClick={() => void pullUnits()}>
          Try again
        </Button>
      </Note>
    ) : units.reach === null ? (
      <div aria-busy="true">
        <RowSkeleton></RowSkeleton>
        <RowSkeleton></RowSkeleton>
      </div>
    ) : units.rows.length === 0 ? (
      <Note>Your collection is empty. Expressions you save from the mentor show up here.</Note>
    ) : undefined

  const expressionGroup = (
    <Group
      title="Expressions"
      items={expressions}
      note={expressionNote}
      expanded={view.expressions}
      onToggle={open => setGroupOpen(term, "expressions", open)}
      className="max-tablet:order-1"
      render={hit => (
        <ExpressionRow
          hit={hit}
          episodeName={names.get(hit.unit.slug) ?? ""}
          onPick={() => {
            if (sub) rememberRecent({ kind: "expression", unitId: hit.unit.id, sub })
            onPick()
          }}
        ></ExpressionRow>
      )}
    ></Group>
  )

  const shownChannels = byMeaning ? [] : channels
  const leftEmpty = units.reach !== null && !expressionNote && expressions.length === 0 && shownChannels.length === 0
  const rightEmpty = byMeaning || column.state === "empty"
  const total = expressions.length + shownChannels.length + (column.search.episodes.data?.pages[0]?.total ?? 0)

  const status = (
    <p aria-live="polite" className="sr-only">
      {column.state === "loading" ? "" : total === 1 ? "1 result" : `${total} results`}
    </p>
  )

  if (leftEmpty && rightEmpty)
    return (
      <div ref={outerRef} className="flex h-full flex-col">
        {status}
        <EmptyNote>No matches. Try a shorter word or another spelling.</EmptyNote>
      </div>
    )

  if (byMeaning)
    return (
      <div
        ref={outerRef}
        {...{ [DRAG_SCROLLS]: "" }}
        className="h-full overflow-y-auto overscroll-contain max-tablet:pb-[max(1rem,env(safe-area-inset-bottom))] tablet:-mx-(--search-edge) tablet:px-(--search-edge)"
      >
        {status}
        <div className="mx-auto w-full max-w-165">{expressionGroup}</div>
      </div>
    )

  return (
    <div
      ref={outerRef}
      {...{ [DRAG_SCROLLS]: "" }}
      onScroll={event => rememberScroll(term, "left", event.currentTarget.scrollTop)}
      className="flex h-full flex-col overflow-y-auto overscroll-contain max-tablet:pb-[max(1rem,env(safe-area-inset-bottom))] tablet:grid tablet:grid-cols-[2fr_1px_3fr] tablet:gap-x-6 tablet:overflow-visible"
    >
      {status}
      <div
        ref={left}
        {...{ [DRAG_SCROLLS]: "" }}
        onScroll={event => rememberScroll(term, "left", event.currentTarget.scrollTop)}
        className="max-tablet:contents tablet:-mr-6 tablet:flex tablet:min-h-0 tablet:flex-col tablet:overflow-y-auto tablet:overscroll-contain tablet:pr-6 tablet:pb-8"
      >
        {leftEmpty ? (
          <EmptyNote>No matching expressions or channels.</EmptyNote>
        ) : (
          <>
            {expressionGroup}
            <Group
              title="Channels"
              items={shownChannels}
              expanded={view.channels}
              onToggle={open => setGroupOpen(term, "channels", open)}
              className="max-tablet:order-3"
              render={hit => (
                <ChannelRow
                  channel={hit.item as Channel}
                  ranges={hit.ranges}
                  onPick={() => {
                    rememberRecent({ kind: "channel", channelSlug: hit.item.channelSlug })
                    onPick()
                  }}
                ></ChannelRow>
              )}
            ></Group>
          </>
        )}
      </div>
      <div aria-hidden="true" className="bg-fg/10 max-tablet:hidden"></div>
      <div
        ref={right}
        {...{ [DRAG_SCROLLS]: "" }}
        onScroll={event => rememberScroll(settledTerm, "right", event.currentTarget.scrollTop)}
        className="max-tablet:contents tablet:-mr-(--search-edge) tablet:flex tablet:min-h-0 tablet:flex-col tablet:overflow-y-auto tablet:overscroll-contain tablet:pr-(--search-edge) tablet:pb-8"
      >
        <div className="flex flex-1 flex-col pb-3 max-tablet:order-2">
          <EpisodesColumn column={column} list={list} titleHits={titleHits} onPick={onPick}></EpisodesColumn>
        </div>
      </div>
    </div>
  )
}

export default Results
