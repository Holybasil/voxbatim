import type { ReviewSource } from "../../shared/review.ts"

export const GRADE_BY = ["mentor", "machine", "user"] as const
export type GradeBy = (typeof GRADE_BY)[number]

export interface ReviewSentence {
  source: ReviewSource
  slug: string | null
  episodeName: string | null
  text: string
  span: string
  zh: string | null
  unitId: string | null
}
