"use client"

import { parseAsStringLiteral, useQueryState } from "nuqs"

import InlineScript from "@/components/InlineScript"
import { Segmented } from "@/components/ui/segmented"

export const SHOWS = ["all", "unfinished", "finished"] as const
export type Show = (typeof SHOWS)[number]

const SHOW_LABELS: Record<Show, string> = { all: "All", unfinished: "Unfinished", finished: "Finished" }
const SHOW_ITEMS = SHOWS.map(value => ({ value, label: SHOW_LABELS[value] }))

export const useShow = () => useQueryState("show", parseAsStringLiteral(SHOWS).withDefault("all"))

export const ShowFilterFallback = () => (
  <Segmented label="Show episodes" options={SHOW_ITEMS} value={null} onChange={() => {}}></Segmented>
)

const FILTERED = JSON.stringify(SHOWS.filter(show => show !== "all"))

export const FilteredScript = () => (
  <InlineScript
    html={`(function(){var s=new URLSearchParams(location.search).get("show");if(${FILTERED}.indexOf(s)>-1)document.documentElement.dataset.show=s})()`}
  ></InlineScript>
)

const ShowFilter = () => {
  const [show, setShow] = useShow()
  return (
    <Segmented
      label="Show episodes"
      options={SHOW_ITEMS}
      value={show}
      onChange={value => void setShow(value)}
    ></Segmented>
  )
}

export default ShowFilter
