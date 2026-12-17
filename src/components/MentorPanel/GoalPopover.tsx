"use client"

import { Field } from "@base-ui/react/field"
import { Popover } from "@base-ui/react/popover"
import clsx from "clsx"
import { CircleQuestionMark, SquarePen } from "lucide-react"

import { type FormEvent, type RefObject, useCallback, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { MAX_GOAL_LENGTH } from "@/lib/mentor-overview"
import { useSaveGoal } from "@/lib/mentor-panel-sync"

const GoalHelp = () => (
  <Popover.Root>
    <Popover.Trigger openOnHover delay={150} className="inline-flex h-6 items-center gap-1 uppercase outline-hidden">
      Your goal
      <CircleQuestionMark aria-hidden="true" className="size-3"></CircleQuestionMark>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner
        data-mentor-panel-popup=""
        className="z-popup outline-hidden"
        sideOffset={4}
        collisionPadding={16}
      >
        <Popover.Popup className="w-max max-w-(--available-width) origin-(--transform-origin) rounded-card border border-fg/10 bg-panel p-3 text-meta text-fg-soft outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
          Changes show up in tomorrow’s summary.
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
)

const GoalPopover = ({
  goal,
  open,
  onOpenChange,
  anchor,
  from,
}: {
  goal: string
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor: RefObject<HTMLElement | null>
  from: { width: number; height: number } | null
}) => {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(goal)
  const [failed, setFailed] = useState(false)
  const save = useSaveGoal()
  const form = useRef<HTMLFormElement | null>(null)
  const placePopup = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !from) return
      const box = node.getBoundingClientRect()
      const bottom = Math.max(0, box.height - from.height)
      const left = Math.max(0, box.width - from.width)
      node.style.setProperty("--morph-clip", `inset(0px 0px ${bottom}px ${left}px round var(--radius-card))`)
    },
    [from],
  )

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (save.isPending) return
    setFailed(false)
    try {
      await save.mutateAsync(draft.trim())
      setEditing(false)
      if (draft.trim() === "") onOpenChange(false)
    } catch {
      setFailed(true)
    }
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={next => {
        onOpenChange(next)
        if (!next) {
          setEditing(false)
          setFailed(false)
        }
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          data-mentor-panel-popup=""
          anchor={anchor}
          className="z-popup outline-hidden"
          sideOffset={4}
          collisionPadding={16}
          align="end"
        >
          <Popover.Popup
            ref={placePopup}
            className={clsx(
              "flex w-[min(19rem,calc(100vw-2rem))] origin-(--transform-origin) flex-col gap-3 rounded-card border border-fg/10 bg-page p-4 text-fg-soft outline-hidden data-ending-style:opacity-0 motion-reduce:transition-none",
              from
                ? "transition-[clip-path,opacity] duration-300 ease-drawer [clip-path:inset(-2rem_round_3rem)] data-starting-style:[clip-path:var(--morph-clip)]"
                : "transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-starting-style:scale-[0.98] data-starting-style:opacity-0",
            )}
          >
            <div className="flex items-center">
              <Popover.Title className="text-label font-medium tracking-wide text-fg-muted">
                <GoalHelp></GoalHelp>
              </Popover.Title>
              {!editing && (
                <Button
                  variant="icon"
                  size="sm"
                  aria-label="Edit"
                  className="-mr-2 ml-auto"
                  onClick={() => {
                    setDraft(goal)
                    setEditing(true)
                  }}
                >
                  <SquarePen aria-hidden="true"></SquarePen>
                </Button>
              )}
            </div>
            {editing ? (
              <form ref={form} onSubmit={submit} className="flex flex-col gap-3">
                <Field.Root className="flex flex-col gap-2">
                  <Field.Label className="sr-only">Your goal</Field.Label>
                  <Field.Control
                    autoFocus
                    render={<textarea rows={2}></textarea>}
                    value={draft}
                    maxLength={MAX_GOAL_LENGTH}
                    onChange={event => setDraft(event.target.value.replaceAll("\n", " "))}
                    onKeyDown={event => {
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return
                      event.preventDefault()
                      form.current?.requestSubmit()
                    }}
                    className="resize-none rounded-row border border-fg/10 bg-fg/5 px-4 py-2 text-body text-fg outline-hidden focus:border-focus"
                  ></Field.Control>
                  {failed && (
                    <p role="alert" className="text-meta text-fg-muted">
                      Couldn’t save that. Try again.
                    </p>
                  )}
                </Field.Root>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="text"
                    size="sm"
                    onClick={() => {
                      setEditing(false)
                      setFailed(false)
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm" aria-disabled={save.isPending}>
                    Save
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-body text-fg">{goal}</p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export default GoalPopover
