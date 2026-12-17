import { PartyPopper, Sprout, Telescope, Vibrate } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { startPracticeFromRecords, startShadowPractice } from "@/lib/mentor-session-sync"
import type { DayNext, DayNote, DaySection, PractiseList } from "@/lib/records"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"
import { ReviewLine, ReviewRows, ReviewSection, Said } from "./Review"

const SECTIONS: { key: "remember" | "gotIt" | "comeBack"; icon: LucideIcon; tint: string; title: string }[] = [
  { key: "remember", icon: Sprout, tint: "text-accent", title: "Worth remembering" },
  { key: "gotIt", icon: PartyPopper, tint: "text-success", title: "Got it today" },
  { key: "comeBack", icon: Vibrate, tint: "text-caution", title: "Come back to these" },
]

const practiseOf = (next: DayNext, list: PractiseList | null) => {
  if (next.from !== "list" || !list) return null
  const { item } = next
  if (item.kind === "shadow") {
    const entry = list.shadow.find(word => word.word === item.word)
    return entry
      ? {
          done: entry.done,
          start: () =>
            startShadowPractice({ overviewId: list.overviewId, week: list.week, words: list.shadow, word: entry.word }),
        }
      : null
  }
  const row = list.practise.find(entry => entry.profileId === item.profileId)
  return row
    ? {
        done: row.done,
        start: () =>
          startPracticeFromRecords({ overviewId: list.overviewId, period: list.period, rows: list.practise, row }),
      }
    : null
}

const NextStep = ({ next, list, first }: { next: DayNext; list: PractiseList | null; first: boolean }) => {
  const practise = practiseOf(next, list)
  const title = next.item.kind === "shadow" ? next.item.word : next.item.expression
  return (
    <ReviewSection icon={Telescope} tint="text-fg" title="Next step" first={first}>
      <Said text={next.text}></Said>
      <ReviewLine
        row={{ title, label: next.label, zh: next.zh ?? "" }}
        aside={
          practise && (
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              disabled={practise.done}
              onClick={practise.start}
            >
              {practise.done ? "Done" : "Practice"}
            </Button>
          )
        }
      ></ReviewLine>
    </ReviewSection>
  )
}

const DayReview = ({ note }: { note: DayNote }) => {
  const shown = SECTIONS.flatMap(entry => {
    const section: DaySection | null = note.sections?.[entry.key] ?? null
    return section ? [{ ...entry, section }] : []
  })
  return (
    <div className="flex flex-col gap-6">
      {note.lead && (
        <p lang={LEARNER_LANGUAGE} className="text-body text-fg-soft">
          {note.lead}
        </p>
      )}
      {shown.map(({ key, icon, tint, title, section }, index) => (
        <ReviewSection key={key} icon={icon} tint={tint} title={title} first={index === 0 && !note.lead}>
          {section.text && <Said text={section.text}></Said>}
          <ReviewRows rows={section.rows}></ReviewRows>
        </ReviewSection>
      ))}
      {note.next && <NextStep next={note.next} list={note.list} first={shown.length === 0 && !note.lead}></NextStep>}
    </div>
  )
}

export default DayReview
