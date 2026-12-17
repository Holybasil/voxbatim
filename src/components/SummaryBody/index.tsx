import type { Summary, WeakProblem } from "@/lib/review-grade"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"

const PROBLEM: Record<WeakProblem, string> = {
  missed: "Didn’t catch it",
  not_understood: "Didn’t get it",
  misread: "Took it the wrong way",
}

const SummaryBody = ({ summary }: { summary: Summary }) => (
  <div lang={LEARNER_LANGUAGE} className="flex flex-col gap-4">
    {summary.overview_zh && <p className="text-body text-fg">{summary.overview_zh}</p>}
    {summary.weak.length > 0 && (
      <ul className="flex flex-col gap-3">
        {summary.weak.map((weak, index) => (
          <li key={index} className="flex flex-col gap-1">
            <p className="text-body">
              <span className="font-medium text-fg">{weak.expression}</span>{" "}
              <span lang="en" className="text-fg-muted">
                {PROBLEM[weak.problem]}
              </span>
            </p>
            <p className="text-body text-fg-muted">{weak.note_zh}</p>
          </li>
        ))}
      </ul>
    )}
  </div>
)

export default SummaryBody
