"use client"

import clsx from "clsx"
import { ChevronRight, ChevronUp, LoaderCircle } from "lucide-react"

import { type ReactNode, useMemo } from "react"

import { Button } from "@/components/ui/button"
import { type EpisodeBlock, useBlockLines, useCaptionSearch } from "@/hooks/use-caption-search"
import { BLOCK_PREVIEW, listenedTimes } from "@/lib/caption-search"
import type { EpisodeListEntry } from "@/lib/channels"
import { useCompletions } from "@/lib/episode-completions-sync"
import { useProgress } from "@/lib/episode-progress-sync"
import { rememberRecent } from "@/lib/recent-searches"
import type { Hit, Range } from "@/lib/site-search"
import { collapseBlock, expandBlock, useSearchView } from "@/stores/site-search"

import { CaptionRow, CaptionRowSkeleton, EpisodeRow, GroupTitle, RowSkeleton } from "./Rows"
import { useLoadMore } from "./use-load-more"

const Spinner = ({ label }: { label: string }) => (
  <LoaderCircle
    role="status"
    aria-label={label}
    className="size-5 animate-spin text-fg-muted motion-reduce:animate-none"
  />
)

const LoadMoreFailed = ({ onRetry }: { onRetry: () => void }) => (
  <p className="px-2 py-3 text-center text-meta text-fg-muted">
    Couldn’t load more.{" "}
    <Button variant="text" size="inline" onClick={onRetry}>
      Try again
    </Button>
  </p>
)

export const EmptyNote = ({ children }: { children: ReactNode }) => (
  <div data-search-content="" className="flex flex-col items-start gap-3 px-2 pb-3 text-meta text-fg-muted">
    {children}
  </div>
)

const MoreButton = ({ count, onPress }: { count: number; onPress: () => void }) => (
  <Button
    variant="secondary"
    size="sm"
    className="shrink-0 gap-1"
    onPointerDown={event => event.preventDefault()}
    onClick={onPress}
  >
    <span className="font-num">{count}</span> more
    <ChevronRight aria-hidden="true" className="size-3"></ChevronRight>
  </Button>
)

const Block = ({
  term,
  block,
  episode,
  titleRanges,
  onPick,
}: {
  term: string
  block: EpisodeBlock
  episode: EpisodeListEntry
  titleRanges: readonly Range[]
  onPick: () => void
}) => {
  const view = useSearchView(term)
  const expanded = view.blocks.includes(block.slug)
  const more = useBlockLines({ term, block, enabled: expanded })
  const extra = expanded ? (more.data?.pages.flat() ?? []) : []
  const lines = [...block.lines, ...extra]
  const firstLoading = expanded && more.isPending
  const loadingMore = expanded && more.isFetchingNextPage
  const sentinel = useLoadMore({
    active: expanded && more.hasNextPage && !more.isFetchNextPageError && !more.isError,
    busy: more.isFetching,
    load: () => void more.fetchNextPage(),
  })

  const pick = (line: (typeof lines)[number]) => () => {
    rememberRecent({ kind: "sentence", slug: line.slug, text: line.text, n: line.n, t: line.t, zh: line.zh })
    onPick()
  }

  return (
    <section aria-label={episode.name} className="border-fg/10 py-3 not-first-of-type:border-t first-of-type:pt-0">
      <div className="flex items-center gap-3">
        <EpisodeRow
          episode={episode}
          ranges={titleRanges}
          onPick={() => {
            rememberRecent({ kind: "episode", slug: episode.slug })
            onPick()
          }}
        ></EpisodeRow>
        {!expanded && block.total > BLOCK_PREVIEW && (
          <MoreButton count={block.total - BLOCK_PREVIEW} onPress={() => expandBlock(term, block.slug)}></MoreButton>
        )}
        {expanded && more.data !== undefined && (
          <Button
            variant="icon"
            size="sm"
            aria-label="Show fewer lines"
            className="shrink-0"
            onPointerDown={event => event.preventDefault()}
            onClick={() => collapseBlock(term, block.slug)}
          >
            <ChevronUp aria-hidden="true"></ChevronUp>
          </Button>
        )}
        {firstLoading && (
          <span className="grid h-8 w-14 shrink-0 place-items-center">
            <Spinner label="Loading more lines"></Spinner>
          </span>
        )}
      </div>
      {lines.length > 0 && (
        <ul>
          {lines.map(line => (
            <li key={line.id}>
              <CaptionRow line={line} text={line.text} ranges={line.ranges} onPick={pick(line)}></CaptionRow>
            </li>
          ))}
        </ul>
      )}
      {(firstLoading || loadingMore) && <CaptionRowSkeleton></CaptionRowSkeleton>}
      {expanded && more.isError && !more.isFetchNextPageError && (
        <LoadMoreFailed onRetry={() => void more.refetch()}></LoadMoreFailed>
      )}
      {expanded && more.isFetchNextPageError && (
        <LoadMoreFailed onRetry={() => void more.fetchNextPage()}></LoadMoreFailed>
      )}
      <div ref={sentinel} aria-hidden="true"></div>
    </section>
  )
}

export const EpisodesSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-1">
    <RowSkeleton cover></RowSkeleton>
    <CaptionRowSkeleton></CaptionRowSkeleton>
    <CaptionRowSkeleton></CaptionRowSkeleton>
  </div>
)

export type EpisodesState = "loading" | "empty" | "ready" | "error"

const NOT_LISTENED: ReadonlyMap<string, number> = new Map()

export const useEpisodesColumn = ({
  query,
  settledQuery,
  titleHits,
  list,
  enabled,
}: {
  query: string
  settledQuery: string
  titleHits: Hit<EpisodeListEntry>[]
  list: EpisodeListEntry[]
  enabled: boolean
}) => {
  const order = useMemo(() => new Map(list.map((entry, index) => [entry.slug, entry.id ?? -index])), [list])
  const titleSlugs = useMemo(() => titleHits.map(hit => hit.item.slug), [titleHits])
  const progress = useProgress()
  const completions = useCompletions()
  const listened = useMemo(
    () => (progress.reach === "ok" ? listenedTimes(progress.rows, completions.rows) : NOT_LISTENED),
    [progress.reach, progress.rows, completions.rows],
  )
  const search = useCaptionSearch({ query: settledQuery, titleHits: titleSlugs, order, listened, enabled })
  const { counts, episodes } = search
  const debouncing = query.trim() !== settledQuery.trim()
  const total = episodes.data?.pages[0]?.total ?? 0
  const countsReady = counts.data !== undefined && !counts.isPlaceholderData
  const episodesReady = episodes.data !== undefined && !episodes.isPlaceholderData

  const state: EpisodesState =
    counts.isError && !counts.isPlaceholderData
      ? "error"
      : episodes.isError && !episodes.isFetchNextPageError
        ? "error"
        : debouncing || !countsReady
          ? "loading"
          : countsReady && !episodes.isEnabled
            ? "empty"
            : episodesReady
              ? total === 0
                ? "empty"
                : "ready"
              : "loading"

  return { search, state, debouncing }
}

const EpisodesColumn = ({
  column,
  list,
  titleHits,
  onPick,
}: {
  column: ReturnType<typeof useEpisodesColumn>
  list: EpisodeListEntry[]
  titleHits: Hit<EpisodeListEntry>[]
  onPick: () => void
}) => {
  const { search, state } = column
  const { counts, episodes } = search
  const bySlug = useMemo(() => new Map(list.map(entry => [entry.slug, entry])), [list])
  const titleRanges = useMemo(() => new Map(titleHits.map(hit => [hit.item.slug, hit.ranges])), [titleHits])
  const pages = episodes.data?.pages ?? []
  const blocks = pages.flatMap(page => page.blocks.map(block => ({ block, term: page.term })))
  const total = pages[0]?.total ?? 0
  const stale = state === "loading" && blocks.length > 0
  const sentinel = useLoadMore({
    active: state === "ready" && episodes.hasNextPage && !episodes.isFetchNextPageError,
    busy: episodes.isFetching,
    load: () => void episodes.fetchNextPage(),
    tabletOnly: true,
  })

  if (state === "error")
    return (
      <EmptyNote>
        <p>Couldn’t search episodes.</p>
        <Button size="sm" onClick={() => void (counts.isError ? counts.refetch() : episodes.refetch())}>
          Try again
        </Button>
      </EmptyNote>
    )

  if (state === "empty") return <EmptyNote>No matching episodes or captions.</EmptyNote>

  if (blocks.length === 0)
    return (
      <section data-search-content="" aria-label="Episodes" aria-busy="true">
        <div className="flex h-8 items-center px-2 pb-1">
          <GroupTitle>Episodes</GroupTitle>
        </div>
        <EpisodesSkeleton></EpisodesSkeleton>
      </section>
    )

  return (
    <section data-search-content="" aria-label="Episodes" aria-busy={stale} className={clsx(stale && "opacity-50")}>
      <div className="flex h-8 items-center gap-2 px-2 pb-1">
        <GroupTitle>Episodes</GroupTitle>
        <span className="font-num text-label text-fg-muted">{total}</span>
      </div>
      {blocks.map(({ block, term }) => {
        const episode = bySlug.get(block.slug)
        return episode ? (
          <Block
            key={`${term}\0${block.slug}`}
            term={term}
            block={block}
            episode={episode}
            titleRanges={titleRanges.get(block.slug) ?? []}
            onPick={onPick}
          ></Block>
        ) : null
      })}
      {episodes.isFetchNextPageError ? (
        <LoadMoreFailed onRetry={() => void episodes.fetchNextPage()}></LoadMoreFailed>
      ) : episodes.isFetchingNextPage ? (
        <div className="flex justify-center py-4">
          <Spinner label="Loading more episodes"></Spinner>
        </div>
      ) : (
        episodes.hasNextPage &&
        !stale && (
          <div className="flex justify-center py-3 tablet:hidden">
            <Button variant="text" onClick={() => void episodes.fetchNextPage()}>
              More episodes
            </Button>
          </div>
        )
      )}
      <div ref={sentinel} aria-hidden="true"></div>
    </section>
  )
}

export default EpisodesColumn
