"use client"

import type { AnalysisContext, PlacedAnalysis, PlacedExpression } from "@/lib/sentence-analysis"
import type { UnitDraft } from "@/lib/units-store"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import ExpressionCard, { type CardControls } from "./ExpressionCard"
import SavedBefore from "./SavedBefore"
import Section from "./Section"

const MentorAnalysis = ({
  result,
  sentenceText,
  draftFor,
  streaming = false,
  controls,
  context = null,
}: {
  result: PlacedAnalysis
  context?: AnalysisContext | null
  sentenceText: string
  draftFor: (expression: PlacedExpression) => UnitDraft | null
  streaming?: boolean
  controls?: CardControls
}) => {
  const saveable = result.expressions.some(expression => draftFor(expression) !== null)

  return (
    <div className="flex flex-col gap-8">
      <Section title="In context">
        <p lang={LEARNER_LANGUAGE} className="text-body text-fg-soft">
          {result.meaning_zh}
        </p>
      </Section>

      {result.clean_en.trim() !== sentenceText.trim() && (
        <Section title="Smooth version">
          <p className="text-body text-fg-soft">{result.clean_en}</p>
        </Section>
      )}

      {(!streaming || result.expressions.length > 0) && (
        <Section title="Worth learning">
          {result.expressions.length > 0 && (
            <ul className="flex flex-col gap-2">
              {result.expressions.map(expression => (
                <ExpressionCard
                  key={`${expression.surface}-${expression.lemma}`}
                  expression={expression}
                  draftFor={draftFor}
                  streaming={streaming}
                  controls={controls}
                ></ExpressionCard>
              ))}
            </ul>
          )}
          {!saveable && !streaming && (
            <p className="text-meta text-fg-muted">
              Nothing here to save yet. Ask the mentor about the part you want, and it will pick it out for you.
            </p>
          )}
        </Section>
      )}

      {result.grammar.length > 0 && (
        <Section title="Grammar">
          {result.grammar.map(point => (
            <div key={point.point} className="flex flex-col gap-1">
              <p className="text-body text-fg-soft">{point.point}</p>
              <p lang={LEARNER_LANGUAGE} className="text-body text-fg-muted">
                {point.note_zh}
              </p>
            </div>
          ))}
        </Section>
      )}

      {result.confusables.length > 0 && (
        <Section title="Easy to confuse">
          {result.confusables.map(group => (
            <div key={group.words.join("|")} className="flex flex-col gap-1">
              <p className="text-body text-fg-soft">{group.words.join(" / ")}</p>
              <p lang={LEARNER_LANGUAGE} className="text-body text-fg-muted">
                {group.note_zh}
              </p>
            </div>
          ))}
        </Section>
      )}

      {context && context.savedBefore.length > 0 && <SavedBefore items={context.savedBefore}></SavedBefore>}
    </div>
  )
}

export default MentorAnalysis
