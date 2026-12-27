import clsx from "clsx"

import type { ElementType, ReactNode } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import { lemmaDiff, shownLemma } from "@/lib/lemma-diff"
import type { ExpressionDetail } from "@/lib/unit-details"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"

const ExpressionExplanation = ({
  detail,
  label,
  untitled = false,
  titleAs: Title = "p",
  action,
  diffWith,
  summary,
  headHidden = false,
  headOnly = false,
  children,
}: {
  detail: ExpressionDetail
  label?: string
  untitled?: boolean
  titleAs?: ElementType<{ className?: string; children?: ReactNode }>
  action?: ReactNode
  diffWith?: { to: ExpressionDetail; render: (from: string, to: string) => ReactNode }
  summary?: string
  headHidden?: boolean
  headOnly?: boolean
  children?: ReactNode
}) => {
  const title = label ?? detail.lemma
  const field = (key: "sense_zh" | "note_zh" | "example_en" | "example_zh") =>
    diffWith ? diffWith.render(detail[key], diffWith.to[key]) : detail[key]
  const lemma = diffWith ? lemmaDiff(title, detail.lemma, diffWith.to.lemma) : null
  const plainLemma = diffWith ? null : shownLemma(title, detail.lemma)
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div
        data-head=""
        className={clsx("flex min-w-0 flex-col gap-1", headHidden && "invisible motion-reduce:visible")}
      >
        {!untitled && (
          <div className="flex items-start gap-2">
            <Title className="min-w-0 flex-1 text-body text-fg">
              <span className="font-medium">{title}</span>
              {plainLemma !== null && <span className="text-fg-muted"> · {plainLemma}</span>}
              {lemma && lemma.from !== null && lemma.to !== null && (
                <span className="text-fg-muted"> · {diffWith?.render(lemma.from, lemma.to)}</span>
              )}
              {lemma && (lemma.from === null) !== (lemma.to === null) && (
                <span className="text-fg-muted">
                  {" "}
                  {diffWith?.render(
                    lemma.from === null ? "" : `· ${lemma.from}`,
                    lemma.to === null ? "" : `· ${lemma.to}`,
                  )}
                </span>
              )}
            </Title>
            {action}
          </div>
        )}
        {summary !== undefined ? (
          <p className="text-meta text-fg-muted">{summary}</p>
        ) : (
          <>
            <p className="text-meta text-fg-muted">
              {detail.type === detail.pos ? detail.pos : `${detail.pos} · ${detail.type.replace("_", " ")}`}
            </p>
            <p lang={LEARNER_LANGUAGE} className="text-body text-fg-soft">
              {field("sense_zh")}
            </p>
          </>
        )}
      </div>
      {summary === undefined && !headOnly && (
        <>
          <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
            {field("note_zh")}
          </p>
          <p className="mt-1 border-t border-fg/10 pt-2 text-body text-fg-soft">{field("example_en")}</p>
          {(detail.example_zh || diffWith?.to.example_zh) && (
            <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
              {field("example_zh")}
            </p>
          )}
        </>
      )}
      {children}
    </div>
  )
}

export const ExplanationSkeleton = () => (
  <div className="flex min-w-0 flex-1 flex-col gap-1">
    <Skeleton className="my-1 h-4 w-40"></Skeleton>
    <Skeleton className="my-1 h-3.5 w-18"></Skeleton>
    <Skeleton className="my-1 h-4 w-50"></Skeleton>
    <Skeleton className="my-1 h-4 w-full"></Skeleton>
    <Skeleton className="my-1 h-4 w-3/4"></Skeleton>
    <div className="mt-1 border-t border-fg/10 pt-2">
      <Skeleton className="my-1 h-4 w-5/6"></Skeleton>
    </div>
    <Skeleton className="my-1 h-3.5 w-3/5"></Skeleton>
  </div>
)

export const DetailsFailedNote = () => (
  <p role="status" className="text-meta text-fg-muted">
    Couldn&rsquo;t load the mentor&rsquo;s full explanation. Reload the page to try again.
  </p>
)

export default ExpressionExplanation
