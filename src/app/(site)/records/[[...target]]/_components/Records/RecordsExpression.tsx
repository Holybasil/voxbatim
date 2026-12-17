"use client"

import { useQuery } from "@tanstack/react-query"

import { type ReactNode, createContext, useCallback, useContext, useMemo, useRef, useState } from "react"

import ExpressionDialog from "@/components/ExpressionDialog"
import { ExplanationSkeleton } from "@/components/ExpressionExplanation"
import { Button } from "@/components/ui/button"
import { linksQuery } from "@/lib/links-sync"
import { getQueryClient } from "@/lib/query-client"
import {
  type ExpressionEntry,
  type RecordsTarget,
  entryOf,
  recordsMatch,
  visibleStack,
} from "@/lib/related-expressions"
import { unitDetailsQuery } from "@/lib/unit-details-sync"
import { pullUnits, useUnits } from "@/lib/units-sync"

type OpenExpression = (target: RecordsTarget, chip: HTMLElement) => void

const ExpressionContext = createContext<{ open: OpenExpression; prefetch: () => void } | null>(null)

export const useOpenExpression = () => useContext(ExpressionContext)?.open ?? null

export const usePrefetchExpressions = () => useContext(ExpressionContext)?.prefetch

export const useExpressionMatch = (target: RecordsTarget) => {
  const units = useUnits()
  return recordsMatch(target, units.rows, units.reach)
}

interface Shown {
  open: boolean
  root: RecordsTarget | null
  pushed: ExpressionEntry[]
}

const CLOSED: Shown = { open: false, root: null, pushed: [] }

const RecordsExpression = ({ children }: { children: ReactNode }) => {
  const units = useUnits()
  const [shown, setShown] = useState<Shown>(CLOSED)
  const chip = useRef<HTMLElement | null>(null)
  const active = shown.root !== null
  const links = useQuery({ ...linksQuery, enabled: active, staleTime: Infinity })
  const details = useQuery({ ...unitDetailsQuery, enabled: active, staleTime: Infinity })
  const prefetched = useRef(false)
  const prefetch = useCallback(() => {
    if (prefetched.current) return
    prefetched.current = true
    const client = getQueryClient()
    void client.prefetchQuery(linksQuery)
    void client.prefetchQuery(unitDetailsQuery)
  }, [])

  const match = shown.root ? recordsMatch(shown.root, units.rows, units.reach) : null
  const matched = match?.kind === "unit" ? match.unit : null
  const root = useMemo(() => (matched ? entryOf(matched) : null), [matched])
  const visible = useMemo(
    () => (root ? visibleStack([root, ...shown.pushed], units.rows) : []),
    [root, shown.pushed, units.rows],
  )
  const open = shown.open && (match?.kind === "unknown" || visible.length > 0)

  const openExpression = useCallback<OpenExpression>((target, from) => {
    chip.current = from
    setShown({ open: true, root: target, pushed: [] })
  }, [])

  const [retrying, setRetrying] = useState(false)
  const retryUnits = () => {
    setRetrying(true)
    void pullUnits().finally(() => setRetrying(false))
  }
  const failed = match?.kind === "unknown" && units.reach !== null && !retrying
  const placeholder = failed ? (
    <p role="alert" className="text-meta text-fg-muted">
      Couldn&rsquo;t load your saved expressions.{" "}
      <Button variant="text" size="inline" onClick={retryUnits}>
        Try again
      </Button>
    </p>
  ) : (
    <ExplanationSkeleton></ExplanationSkeleton>
  )

  const value = useMemo(() => ({ open: openExpression, prefetch }), [openExpression, prefetch])

  const focusChip = () => {
    const element = chip.current
    if (!element?.isConnected) return true
    element.focus({ preventScroll: true })
    return false
  }

  return (
    <ExpressionContext.Provider value={value}>
      {children}
      <ExpressionDialog
        open={open}
        stack={visible}
        units={units.rows}
        links={links.data}
        details={details.data}
        detailsFailed={details.isError}
        onClose={() => setShown(current => ({ ...current, open: false }))}
        onClosed={() => {
          chip.current = null
          setShown(CLOSED)
        }}
        onPush={entry => setShown(current => ({ ...current, pushed: [...visible.slice(1), entry] }))}
        onBack={() => setShown(current => ({ ...current, pushed: visible.slice(1, -1) }))}
        finalFocus={focusChip}
        placeholder={placeholder}
        retryLinks={links.isError && !links.data && !links.isFetching ? () => void links.refetch() : null}
      ></ExpressionDialog>
    </ExpressionContext.Provider>
  )
}

export default RecordsExpression
