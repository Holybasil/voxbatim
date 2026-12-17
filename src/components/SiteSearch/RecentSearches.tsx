"use client"

import { Popover } from "@base-ui/react/popover"
import { Trash2 } from "lucide-react"

import { useMemo } from "react"

import ConfirmPopup from "@/components/ConfirmPopup"
import { Button } from "@/components/ui/button"
import type { Channel, EpisodeListEntry } from "@/lib/channels"
import type { PullView } from "@/lib/pull"
import {
  type Recent,
  clearRecents,
  recentKey,
  rememberRecent,
  useRecentSearches,
  visibleRecents,
} from "@/lib/recent-searches"
import type { ExpressionHit } from "@/lib/site-search"
import type { Unit } from "@/lib/units-store"
import { SEARCH_INPUT_ID } from "@/stores/site-search"

import { ChannelRow, EpisodeRow, ExpressionRow, GroupTitle, RecentSentenceRow } from "./Rows"

const expressionHit = (unit: Unit): ExpressionHit => ({
  unit,
  title: unit.selectedText ?? unit.sentenceText,
  sense: unit.enrich?.senseZh ?? "",
  sentence: unit.selectedText === null ? null : unit.sentenceText,
  titleRanges: [],
  senseRanges: [],
  sentenceRanges: [],
})

const RecentSearches = ({
  list,
  channels,
  units,
  sub,
  onPick,
}: {
  list: EpisodeListEntry[]
  channels: Channel[]
  units: PullView<Unit>
  sub: string | null
  onPick: () => void
}) => {
  const items = useRecentSearches(state => state.items)
  const episodes = useMemo(() => new Map(list.map(entry => [entry.slug, entry])), [list])
  const channelBySlug = useMemo(() => new Map(channels.map(channel => [channel.channelSlug, channel])), [channels])
  const unitById = useMemo(() => new Map(units.rows.map(unit => [unit.id, unit])), [units.rows])
  const shown = useMemo(
    () =>
      visibleRecents(items ?? [], {
        slugs: new Set(episodes.keys()),
        channels: new Set(channelBySlug.keys()),
        sub,
        units: { reach: units.reach, ids: new Set(unitById.keys()) },
      }),
    [items, episodes, channelBySlug, sub, units.reach, unitById],
  )

  if (shown.length === 0) return null

  const pick = (item: Recent) => () => {
    rememberRecent(item)
    onPick()
  }

  const clear = () => {
    clearRecents()
    document.getElementById(SEARCH_INPUT_ID)?.focus()
  }

  const render = (item: Recent) => {
    switch (item.kind) {
      case "sentence": {
        const episode = episodes.get(item.slug)
        return episode ? (
          <RecentSentenceRow line={item} text={item.text} episode={episode} onPick={pick(item)}></RecentSentenceRow>
        ) : null
      }
      case "episode": {
        const episode = episodes.get(item.slug)
        return episode ? <EpisodeRow episode={episode} onPick={pick(item)}></EpisodeRow> : null
      }
      case "channel": {
        const channel = channelBySlug.get(item.channelSlug)
        return channel ? <ChannelRow channel={channel} onPick={pick(item)}></ChannelRow> : null
      }
      case "expression": {
        const unit = unitById.get(item.unitId)
        return unit ? (
          <ExpressionRow
            hit={expressionHit(unit)}
            episodeName={episodes.get(unit.slug)?.name ?? ""}
            onPick={pick(item)}
          ></ExpressionRow>
        ) : null
      }
    }
  }

  return (
    <section data-search-content="" aria-label="Recently Searched" className="px-2">
      <div className="flex h-8 items-center justify-between px-2 pb-1">
        <GroupTitle>Recently Searched</GroupTitle>
        <Popover.Root>
          <Button
            render={<Popover.Trigger></Popover.Trigger>}
            variant="icon"
            size="sm"
            aria-label="Clear recent searches"
            className="-my-1 shrink-0"
          >
            <Trash2 aria-hidden="true"></Trash2>
          </Button>
          <ConfirmPopup
            title="Clear recent searches?"
            description="Nothing you saved is removed."
            keepLabel="Keep them"
            confirmLabel="Clear"
            side="bottom"
            onConfirm={clear}
          ></ConfirmPopup>
        </Popover.Root>
      </div>
      <ul>
        {shown.map(item => (
          <li key={recentKey(item)} className="flex *:flex-1">
            {render(item)}
          </li>
        ))}
      </ul>
    </section>
  )
}

export default RecentSearches
