"use client"

import { Toast } from "@base-ui/react/toast"

import { createContext, useContext, useMemo } from "react"

import { pausedRefusal, pausedUntilOfError } from "@/lib/db-paused"
import { signInHref } from "@/lib/sign-in-href"
import { type UnitDraft, draftKey, unitKey } from "@/lib/units-store"
import {
  type SourceChange,
  authStateOf,
  isSavePending,
  isUpdatePending,
  reachOfError,
  useRemoveUnit,
  useSaveUnit,
  useUnits,
  useUpdateSource,
} from "@/lib/units-sync"
import { refusingUntil } from "@/stores/notices"
import { labelExcerpt } from "@/utils"

/**
 * Saving and unsaving an expression, wherever the request comes from.
 *
 * Extracted from `Player` when a second caller appeared, which saves the whole sentence — now the
 * sentence drawer's save. Duplicating it would have meant two sign-in prompts and two toast
 * vocabularies. The ordering between the two callers lives in the mutations' shared scope.
 */
export const SignInReturnContext = createContext<string | null>(null)

export const useSaveExpression = (signInTo?: string) => {
  const fromContext = useContext(SignInReturnContext)
  const returnTo = signInTo ?? fromContext
  const units = useUnits()

  // Read rather than asked for: the session cookie is httpOnly, so the only way to know is to have
  // made a request. `unknown` until a pull answers, and a save attempted before then finds out from
  // its own 401.
  const authState = authStateOf(units.reach)

  const byKey = useMemo(() => new Map(units.rows.map(unit => [unitKey(unit), unit])), [units.rows])
  const save = useSaveUnit()
  const remove = useRemoveUnit()
  const update = useUpdateSource()

  const toast = Toast.useToastManager()

  /*
   * The prompt a signed-out reader gets, and the only place in the app that says signing in exists.
   * There is no redirect and no nav link: listening, captions and translations are public, and a
   * login wall for the sake of an optional feature would take the product away from everyone who
   * only wants to listen.
   */
  const askToSignIn = () => {
    const href = returnTo ?? signInHref(`${window.location.pathname}${window.location.search}`)

    toast.add({
      description: "Sign in to save expressions. Listening, captions and translations don't need it.",
      timeout: 8000,
      actionProps: {
        children: "Sign in",
        onClick: () => window.location.assign(href),
      },
    })
  }

  /**
   * Whatever is stored under this draft's key, or undefined. A save still in flight is already here,
   * so every control showing this expression flips at once.
   *
   * Goes through `draftKey`, which `buildUnit` also uses. Two derivations would drift, and the
   * result is a button reading Save for something already stored whose click then does nothing.
   */
  const savedUnitFor = (draft: UnitDraft) => byKey.get(draftKey(draft))

  const isSaved = (draft: UnitDraft) => savedUnitFor(draft) !== undefined

  const reportPaused = (verb: "save" | "remove", excerpt: string, until: string | null) =>
    void toast.add({ description: pausedRefusal(verb, excerpt, until), priority: "high", timeout: 6000 })

  /**
   * Remove one, and say so when the server did not hear about it.
   *
   * The row comes back on failure; the toast says why.
   */

  const removeAndReport = (unit: NonNullable<ReturnType<typeof savedUnitFor>>, excerpt: string) => {
    const paused = refusingUntil()
    if (paused) return reportPaused("remove", excerpt, paused)
    void remove.mutateAsync(unit).catch((error: unknown) => {
      const reach = reachOfError(error)
      if (reach === "signed-out") return askToSignIn()
      if (reach === "paused") return reportPaused("remove", excerpt, pausedUntilOfError(error))
      toast.add({
        description: `Couldn’t remove “${excerpt}”. The server wasn’t reachable.`,
        timeout: 6000,
      })
    })
  }

  /**
   * Save it, or remove it if it is already there.
   *
   * `label` is what the toasts name. The caller supplies it because the two callers mean different
   * things by "this": the transport means the selected words, the drawer means its sentence.
   */
  const toggleSaved = (draft: UnitDraft, label: string = draft.selectedText) => {
    const excerpt = labelExcerpt(label)

    // The optimistic row carries an id the table has never seen; removing it now would delete nothing.
    if (isSavePending(draft)) return

    const saved = savedUnitFor(draft)
    if (saved) return removeAndReport(saved, excerpt)

    // Known signed out: refuse before asking, so the control never flips to Saved and back.
    if (authState === "signed-out") return askToSignIn()
    const paused = refusingUntil()
    if (paused) return reportPaused("save", excerpt, paused)

    void save.mutateAsync(draft).catch((error: unknown) => reportSaveFailure(error, excerpt))
  }

  /*
   * Offline, or the database is down. Nothing was saved anywhere — the server is the only home
   * a unit has — so this says so plainly rather than implying a copy is waiting somewhere.
   */
  const reportSaveFailure = (error: unknown, excerpt: string) => {
    const reach = reachOfError(error)
    if (reach === "signed-out") return askToSignIn()
    if (reach === "paused") return reportPaused("save", excerpt, pausedUntilOfError(error))
    toast.add({
      description: `Couldn’t save “${excerpt}”. The server wasn’t reachable.`,
      priority: "high",
      timeout: 6000,
    })
  }

  const saveRevision = (draft: UnitDraft, label: string) => {
    if (isSavePending(draft) || savedUnitFor(draft)) return null
    if (authState === "signed-out") {
      askToSignIn()
      return null
    }
    const paused = refusingUntil()
    if (paused) {
      reportPaused("save", labelExcerpt(label), paused)
      return null
    }
    return save.mutateAsync(draft).then(
      () => true,
      (error: unknown) => {
        reportSaveFailure(error, labelExcerpt(label))
        return false
      },
    )
  }

  const updateCard = (draft: UnitDraft, change: SourceChange) => {
    if (isSavePending(draft) || isUpdatePending(change.unit.id, change.source)) return null
    return update.mutateAsync(change).then(
      () => true,
      (error: unknown) => {
        if (reachOfError(error) === "signed-out") askToSignIn()
        else toast.add({ description: "Couldn't update the card.", priority: "high", timeout: 6000 })
        return false
      },
    )
  }

  return { authState, isSaved, savedUnitFor, saveRevision, toggleSaved, updateCard }
}
