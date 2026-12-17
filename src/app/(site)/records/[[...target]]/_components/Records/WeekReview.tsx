import { Activity, ScanEye, ScanSearch, TrendingUp } from "lucide-react"

import type { ReactNode } from "react"

import type { WeekReview as Review } from "@/lib/mentor-overview"
import type { LearnedPoint } from "@/lib/records"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"
import LearnedChart from "./LearnedChart"
import { NotWritten, ReviewRows, ReviewSection, Said } from "./Review"

const WeekReview = ({
  review,
  learned,
  cells,
  practise,
  tiers,
}: {
  review: Review
  learned: readonly LearnedPoint[] | null
  cells: ReactNode
  practise: ReactNode
  tiers: ReactNode
}) => (
  <div className="flex flex-col gap-6">
    <header className="flex flex-col gap-2">
      <h2 className="text-heading font-medium text-fg">Your week in review</h2>
      {review.lead && (
        <p lang={LEARNER_LANGUAGE} className="text-body text-fg-soft">
          {review.lead}
        </p>
      )}
    </header>
    <ReviewSection icon={Activity} tint="text-fg" title="Learning activity">
      {review.activity ? <Said text={review.activity}></Said> : <NotWritten></NotWritten>}
      {cells}
    </ReviewSection>
    <ReviewSection icon={ScanSearch} tint="text-fg" title="Learning patterns">
      {review.patterns ? (
        <>
          <Said text={review.patterns.text}></Said>
          <ReviewRows rows={review.patterns.rows}></ReviewRows>
        </>
      ) : (
        <NotWritten></NotWritten>
      )}
    </ReviewSection>
    <ReviewSection icon={TrendingUp} tint="text-fg" title="Progress" action={tiers}>
      {learned && <LearnedChart points={learned}></LearnedChart>}
      {review.progress ? (
        <>
          <Said text={review.progress.text}></Said>
          <ReviewRows rows={review.progress.rows}></ReviewRows>
        </>
      ) : (
        <NotWritten></NotWritten>
      )}
    </ReviewSection>
    <ReviewSection icon={ScanEye} tint="text-fg" title="Next focus">
      {review.focus ? <Said text={review.focus}></Said> : <NotWritten></NotWritten>}
      {practise}
    </ReviewSection>
  </div>
)

export default WeekReview
