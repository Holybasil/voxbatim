import type { Metadata } from "next"

import PageShell from "@/components/PageShell"

import ReviewSession from "./_components/ReviewSession"

export const metadata: Metadata = { title: "Review" }

const ReviewPage = () => (
  <PageShell title="Review">
    <ReviewSession></ReviewSession>
  </PageShell>
)

export default ReviewPage
