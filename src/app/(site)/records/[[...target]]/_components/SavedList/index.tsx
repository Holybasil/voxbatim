"use client"

import { Toast } from "@base-ui/react/toast"
import { useQueryState } from "nuqs"

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import ExpressionDialog from "@/components/ExpressionDialog"
import MentorDialog from "@/components/MentorDialog"
import PageState from "@/components/PageState"
import PausedState, { useResumedReach } from "@/components/PausedState"
import Toaster from "@/components/Toaster"
import { Button } from "@/components/ui/button"
import { useMayBeSignedIn, useMe } from "@/hooks/use-me"
import { loadSentence, sourceAt, useSentencePlayer } from "@/hooks/use-sentence-playback"
import { useWarm } from "@/hooks/use-warm"
import { timedCaption } from "@/lib/caption-words"
import { pausedRefusal, pausedUntilOfError } from "@/lib/db-paused"
import { type EpisodeAssets, loadEpisodeAssets } from "@/lib/episode-assets"
import { useLinks } from "@/lib/links-sync"
import {
  type ExpressionEntry,
  entryOf,
  recordsMatch,
  relatedCount,
  relatedOf,
  visibleStack,
} from "@/lib/related-expressions"
import { type SavedGroup, freezeOrder, groupBySentence } from "@/lib/saved-groups"
import { needsSenseRetry, retrySensesOnce } from "@/lib/sense-retry"
import { findSentenceWindow } from "@/lib/sentence-audio"
import { signInHref } from "@/lib/sign-in-href"
import { type Arrival, arrivalGone, awaitArrival, settleArrival } from "@/lib/unit-arrival"
import { useUnitDetails } from "@/lib/unit-details-sync"
import { unitParams } from "@/lib/unit-params"
import type { Unit } from "@/lib/units-store"
import { type Reach, cachedUnit, pullUnits, reachOfError, unitsNow, useRemoveUnit, useUnits } from "@/lib/units-sync"
import { refusingUntil } from "@/stores/notices"
import { labelExcerpt } from "@/utils"

import { renderPart } from "../CaptionParts"
import SavedCard from "./SavedCard"
import SavedRows, { groupHolds } from "./SavedRows"
import SavedSkeleton from "./SavedSkeleton"

interface SavedListProps {
  /** Which saved units this list shows: the ones saved on the day or in the week Records has open. */
  keep: (unit: Unit) => boolean
  hold: boolean
  /** What the list says when it has nothing to show. */
  empty: ReactNode
}

interface MentorCard {
  key: string
  slug: string
  sentenceText: string
  sentenceZh: string | null
  episodeName: string
  index: number
}

interface ExpressionState {
  open: boolean
  stack: ExpressionEntry[]
  cardKey: string | null
  from: DOMRect | null
  fromMentor: boolean
}

const CLOSED_EXPRESSION: ExpressionState = { open: false, stack: [], cardKey: null, from: null, fromMentor: false }

const SIGN_IN_HREF = signInHref("/records")

const byData = (attribute: string, value: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-${attribute}]`)].find(
    element => element.getAttribute(`data-${attribute}`) === value,
  )

const focusFirst = (elements: (HTMLElement | null | undefined)[]) => {
  const element = elements.find(candidate => candidate)
  element?.focus({ preventScroll: true })
  return element ? false : true
}

const contextOf = (assets: EpisodeAssets, index: number) => {
  const spoken = (from: number, step: number) => {
    const lines: string[] = []
    for (let at = from; at >= 0 && at < assets.rows.length && lines.length < 2; at += step) {
      if (assets.rows[at]?.text?.trim()) lines.push(assets.rows[at].text)
    }
    return lines
  }
  return { before: spoken(index - 1, -1).reverse(), after: spoken(index + 1, 1) }
}

const SavedList = (props: SavedListProps) => (
  <Toast.Provider>
    <SavedListBody {...props}></SavedListBody>
    <Toaster></Toaster>
  </Toast.Provider>
)

const SavedListBody = ({ keep, hold, empty }: SavedListProps) => {
  const unitsView = useUnits()
  const units = unitsView.rows
  const shown = useMemo(() => units.filter(keep), [units, keep])
  const episodes = useEpisodeBySlug()
  const me = useMe()
  const signedIn = me.status === "signed-in"
  const go = useMayBeSignedIn()

  useEffect(() => {
    if (signedIn && needsSenseRetry(units, Date.now())) void retrySensesOnce()
  }, [signedIn, units])

  /*
   * How far the last pull got, or null while one is in flight.
   *
   * `pullUnits` has always returned this and this page used to discard it, leaving the empty state
   * to be read off the auth state instead — where `unknown` is the *initial* value, not a failure.
   * So an offline reader, or a reader here while the database was down, sat on "Loading…"
   * indefinitely: no message, no retry, nothing to distinguish it from a slow request. Keeping the
   * value is the whole fix; the four states below were already four different situations.
   */
  const [pulled, setPull] = useState<Reach | null>(null)
  const [arrival, setArrival] = useState<Arrival | null>(null)
  const warm = useWarm()
  const pull = useResumedReach(pulled, unitsView.reach)

  const settle = useCallback((reach: Reach) => {
    const view = unitsNow()
    setPull(reach)
    setArrival(current => settleArrival(current, id => recordsMatch({ unitId: id }, view.rows, reach).kind === "gone"))
  }, [])

  // On mount `pull` is already null, so there is nothing to reset — only the retry below has to put
  // it back before asking again. Resetting here as well would be a synchronous setState in an
  // effect, which `react-hooks/set-state-in-effect` rejects, and rightly: it renders twice to reach
  // the state it started in.
  useEffect(() => {
    if (!go) return
    let live = true
    void pullUnits().then(reach => {
      if (live) settle(reach)
    })
    return () => {
      live = false
    }
  }, [go, settle])

  const retry = () => {
    setPull(null)
    void pullUnits().then(settle)
  }

  /**
   * What a failed removal has to say for itself.
   *
   * The removal drops the row from the cache before the request, so the card goes immediately — and
   * if the request then fails the card comes back. Saying nothing would make that look like the
   * collection undoing itself.
   */
  const [removalError, setRemovalError] = useState<string | null>(null)

  // Stable, because SavedCard is memoised and a fresh function each render would defeat that —
  // every card would re-render three times a second while the mentor dialog plays a line.
  const { mutateAsync: removeUnit } = useRemoveUnit()

  const remove = useCallback(
    (units: Unit[]) => {
      setRemovalError(null)
      const excerpt = labelExcerpt(units[0].selectedText ?? units[0].sentenceText)

      const pausedUntil = refusingUntil()
      if (pausedUntil) {
        setRemovalError(pausedRefusal("remove", excerpt, pausedUntil))
        return
      }

      void Promise.all(units.map(unit => removeUnit(unit))).catch((error: unknown) => {
        const reach = reachOfError(error)
        const message =
          reach === "signed-out"
            ? `Couldn’t remove “${excerpt}”. This browser is signed out.`
            : reach === "paused"
              ? pausedRefusal("remove", excerpt, pausedUntilOfError(error))
              : `Couldn’t remove “${excerpt}”. The server wasn’t reachable.`
        setRemovalError(message)
      })
    },
    [removeUnit],
  )

  const {
    audioRef,
    playingId,
    isPaused,
    loadingId,
    elapsedMs,
    error: playbackError,
    toggle,
    stop,
  } = useSentencePlayer()
  const [unitParam, setTarget] = useQueryState("unit", unitParams.unit)
  const target = hold ? null : unitParam
  const targetReady = pull === "ok" || cachedUnit(unitsView, target) !== undefined
  const clearTarget = useCallback(() => void setTarget(null, { history: "replace" }), [setTarget])
  const links = useLinks()
  const linkMap = links.data
  const hasRelated = useCallback(
    (lemmaKey: string) => linkMap !== undefined && relatedCount(relatedOf(lemmaKey, units, linkMap)) > 0,
    [linkMap, units],
  )
  const unitDetails = useUnitDetails()
  const details = unitDetails.data

  const newestFirst = useMemo(() => groupBySentence(shown), [shown])
  const [firstSeen, setFirstSeen] = useState<ReadonlyMap<string, string>>(() => new Map())
  const frozen = useMemo(() => freezeOrder(newestFirst, firstSeen), [newestFirst, firstSeen])
  if (frozen.seen !== firstSeen) setFirstSeen(frozen.seen)
  const ordered = frozen.ordered
  const orderedKeys = useRef<string[]>([])
  useEffect(() => {
    orderedKeys.current = ordered.map(group => group.key)
  }, [ordered])
  const listed = (unitId: string) => ordered.some(group => groupHolds(group, unitId))
  const targetMissing = (pull === "ok" && target !== null && !listed(target)) || arrivalGone(arrival, listed)
  const revealMissing = useCallback((line: HTMLParagraphElement | null) => {
    line?.closest("main")?.scrollTo({ top: 0 })
  }, [])

  const [mentor, setMentor] = useState<{ open: boolean; card: MentorCard | null }>({ open: false, card: null })
  const [mentorAssets, setMentorAssets] = useState<{ key: string; assets: EpisodeAssets | null } | null>(null)
  const [expression, setExpression] = useState<ExpressionState>(CLOSED_EXPRESSION)
  const [handoff, setHandoff] = useState<ExpressionState | null>(null)
  const [mentorFade, setMentorFade] = useState(false)
  const mentorKey = useRef<string | null>(null)

  useEffect(() => {
    if (!mentor.open) stop()
  }, [mentor.open, stop])

  const closeMentor = useCallback(() => {
    stop()
    setMentor(current => ({ ...current, open: false }))
  }, [stop])

  const openMentor = useCallback(
    (group: SavedGroup) => {
      stop()
      mentorKey.current = group.key
      setMentor({
        open: true,
        card: {
          key: group.key,
          slug: group.slug,
          sentenceText: group.sentenceText,
          sentenceZh: group.sentenceZh,
          episodeName: episodes.get(group.slug)?.name ?? group.slug,
          index: orderedKeys.current.indexOf(group.key),
        },
      })
      void loadEpisodeAssets(group.slug).then(assets => {
        if (mentorKey.current === group.key) setMentorAssets({ key: group.key, assets })
      })
    },
    [episodes, stop],
  )

  const openExpression = useCallback(
    (unit: Unit) =>
      setExpression({
        open: true,
        stack: [entryOf(unit)],
        cardKey: JSON.stringify([unit.slug, unit.sentenceText]),
        from: null,
        fromMentor: false,
      }),
    [setExpression],
  )

  const viewExpression = useCallback(
    (unit: Unit, from: DOMRect) => {
      const cardKey = mentorKey.current
      setMentorFade(true)
      closeMentor()
      setExpression({ open: true, stack: [entryOf(unit)], cardKey, from, fromMentor: true })
    },
    [setExpression, closeMentor],
  )

  const [arrived, setArrived] = useState<string | null>(null)
  if (target === null && arrived !== null) setArrived(null)
  if (targetReady && target !== null && target !== arrived) {
    setArrived(target)
    setArrival(pull === null ? awaitArrival(target) : null)
    const unit = units.find(row => row.id === target)
    const group = ordered.find(candidate => groupHolds(candidate, target))
    if (unit && unit.kind === "selection" && group) {
      const next: ExpressionState = {
        open: true,
        stack: [entryOf(unit)],
        cardKey: group.key,
        from: null,
        fromMentor: false,
      }
      if (mentor.card !== null) {
        setMentor(current => ({ ...current, open: false }))
        setHandoff(next)
      } else setExpression(next)
    }
  }

  const visible = useMemo(() => visibleStack(expression.stack, units), [expression.stack, units])
  const expressionOpen = expression.open && visible.length > 0
  const markedId = expressionOpen ? (expression.stack[0]?.unitId ?? null) : null

  const card = mentor.card
  const assets = card && mentorAssets?.key === card.key ? mentorAssets.assets : undefined
  const found = useMemo(
    () => (card && assets ? findSentenceWindow(assets.rows, card.sentenceText) : null),
    [card, assets],
  )
  const context = useMemo(
    () => (assets && found?.ok ? contextOf(assets, found.index) : { before: [], after: [] }),
    [assets, found],
  )
  const source = assets && found?.ok ? sourceAt(assets, found) : null
  const missing = found !== null && !found.ok
  const owns = card !== null && playingId === card.key
  const timed = card && owns && elapsedMs !== null ? timedCaption(card.sentenceText, source?.offsets, elapsedMs) : null
  const pressMentorPlay = () => {
    if (!card || missing) return
    toggle(card.key, source ? async () => source : () => loadSentence(card.slug, card.sentenceText))
  }

  const mentorNote = card && (missing || found?.ok || playbackError) && (
    <>
      {missing && (
        <p className="text-meta text-fg-muted">
          This line isn&rsquo;t in the episode&rsquo;s captions any more, so it can&rsquo;t be played here. What you
          saved is unchanged.
        </p>
      )}
      {found?.ok && found.ambiguous && (
        <p className="text-meta text-fg-muted">Said more than once in this episode; plays the first.</p>
      )}
      {playbackError !== null && (
        <p role="alert" className="text-meta text-fg-muted">
          {playbackError}
        </p>
      )}
    </>
  )

  const focusMentorCard = () => {
    if (handoff !== null || expression.open || !card) return false
    const keys = orderedKeys.current
    const after = card.index === -1 ? [] : keys.slice(card.index)
    const before = card.index === -1 ? [] : keys.slice(0, card.index).reverse()
    return focusFirst([card.key, ...after, ...before].map(key => byData("mentor-trigger", key)))
  }

  const focusExpressionChip = () => {
    const chip = expression.stack[0]
    if (!chip) return true
    const cardElement = expression.cardKey ? byData("card", expression.cardKey) : undefined
    if (expression.fromMentor && expression.cardKey)
      return focusFirst([byData("mentor-trigger", expression.cardKey), byData("expression-chip", chip.unitId)])
    return focusFirst([
      byData("expression-chip", chip.unitId),
      cardElement?.querySelector<HTMLElement>("[data-expression-chip]"),
      cardElement?.querySelector<HTMLElement>("[data-mentor-trigger]"),
    ])
  }

  const list = (
    <SavedRows
      groups={ordered}
      target={target !== null && target === arrived ? target : null}
      onLanded={clearTarget}
      renderRow={group => (
        <SavedCard
          group={group}
          episodeName={episodes.get(group.slug)?.name ?? group.slug}
          markedId={markedId !== null && group.expressions.some(unit => unit.id === markedId) ? markedId : null}
          onOpenMentor={openMentor}
          onOpenExpression={openExpression}
          onRemove={remove}
        ></SavedCard>
      )}
    ></SavedRows>
  )

  /*
   * Four empty states, and no two of them mean the same thing. "Nothing here yet" once told a
   * signed-out reader their collection was empty when the truth was that nobody had asked for it,
   * and it later told an offline one the same thing forever.
   *
   * Computed rather than returned early, so the `<audio>` below can sit at a fixed position in one
   * unchanging shape — see the comment on it.
   */
  const body =
    shown.length === 0 ? (
      pull === null ? (
        <SavedSkeleton></SavedSkeleton>
      ) : pull === "paused" ? (
        <PausedState placement="in-flow" what="what you’ve saved can’t be shown"></PausedState>
      ) : pull === "unreachable" ? (
        <PageState
          placement="in-flow"
          voice={warm.voice}
          line="Couldn’t reach the server, so this page can’t show what you’ve saved."
          sub="Nothing is lost. It lives in the database, not in this browser."
        >
          <Button onClick={retry}>Try again</Button>
        </PageState>
      ) : pull === "signed-out" ? (
        <div className="flex max-w-prose flex-col items-start gap-4">
          <p className="text-meta text-fg-muted">
            Saved expressions live on the server, so this page needs you signed in. Listening, captions and translations
            don&rsquo;t.
          </p>
          <Button render={<a href={SIGN_IN_HREF} />}>Sign in</Button>
        </div>
      ) : (
        empty
      )
    ) : (
      <>
        {links.isError && (
          <p role="alert" className="mb-4 text-meta text-fg-muted">
            Couldn&rsquo;t load related expressions.{" "}
            <Button variant="text" size="inline" onClick={() => void links.refetch()}>
              Try again
            </Button>
          </p>
        )}
        {list}
      </>
    )

  return (
    <>
      {/*
        Two different failures, each rendered on its own. Merging them with `??` let a single failed
        removal — which is only ever cleared by the *next* removal — hide every playback error after
        it, permanently. "A storage failure is reported, not absorbed" cannot survive one report
        being able to swallow another.
      */}
      {removalError !== null && (
        <p role="alert" className="mb-4 text-meta text-fg-muted">
          {removalError}
        </p>
      )}

      {/*
        One <audio> for the list, at a fixed position in a shape that never changes.

        Removing a unit is optimistic, so deleting the only card mid-sentence flips this straight to
        an empty state. Returning early from that branch left the element in a *different* slot, and
        React reconciles a fragment by index — so it unmounted and remounted, handing the hook a
        fresh element with no `src` while its refs still described the old one. The browser pauses a
        detached media element for us (it is in the HTML spec, and measured here), so no sound
        escapes; what leaked was state. Keeping the element at index 2 of one unchanging fragment is
        what makes it the same element across every transition.

        No src until something is played — scrolling the list must not start downloading an episode.
        The hook assigns it imperatively. It stays on the element rather than a <source> child, or a
        load failure would never reach the element's error handling.
      */}
      <audio ref={audioRef} preload="none"></audio>

      {targetMissing && (
        <p ref={revealMissing} className="mb-4 text-meta text-fg-muted">
          That expression is no longer saved.
        </p>
      )}

      {body}

      <MentorDialog
        open={mentor.open}
        onClose={closeMentor}
        onOpenChangeComplete={open => {
          if (open) return
          stop()
          mentorKey.current = null
          setMentor({ open: false, card: null })
          setMentorAssets(null)
          setMentorFade(false)
          if (handoff) setExpression(handoff)
          setHandoff(null)
        }}
        morphStart={null}
        finalFocus={focusMentorCard}
        stored
        fadeOut={mentorFade}
        onViewExpression={viewExpression}
        hasRelated={hasRelated}
        slug={card?.slug ?? ""}
        episodeName={card?.episodeName ?? ""}
        sentenceText={card?.sentenceText ?? ""}
        sentence={timed ? timed.map(renderPart) : card?.sentenceText}
        sentenceZh={card?.sentenceZh ?? null}
        before={context.before}
        after={context.after}
        sounding={owns && !isPaused}
        loading={card !== null && loadingId === card.key}
        onPress={pressMentorPlay}
        signInHref={SIGN_IN_HREF}
        note={mentorNote}
        contextReady={assets !== undefined}
      ></MentorDialog>

      <ExpressionDialog
        open={expressionOpen}
        stack={visible}
        units={units}
        links={links.data}
        details={details}
        detailsFailed={unitDetails.isError}
        onClose={() => setExpression(current => ({ ...current, open: false }))}
        onClosed={() => setExpression(CLOSED_EXPRESSION)}
        onPush={entry => setExpression(current => ({ ...current, stack: [...visible, entry] }))}
        onBack={() => setExpression(current => ({ ...current, stack: visible.slice(0, -1) }))}
        finalFocus={focusExpressionChip}
        morphFrom={expression.from}
      ></ExpressionDialog>
    </>
  )
}

export default SavedList
