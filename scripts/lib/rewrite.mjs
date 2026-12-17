const query = (text, params) => ({ text, params })

const expressionRow = (row, plan, version) =>
  row.existing
    ? query(
        `update learner_profile set problem = coalesce(problem, $1), weakness = $2, confused_with = $3,
           prompt_version = $4, model = $5, updated_at = now()
         where id = $6 and user_id = $7 and kind = 'expression'`,
        [row.problem, row.weakness, row.confusedWith, version, plan.model, row.id, plan.userId],
      )
    : query(
        `insert into learner_profile
           (id, user_id, kind, lemma_key, sense_no, problem, weakness, confused_with, note_zh, spoken, evidence,
            prompt_version, model)
         values ($1, $2, 'expression', $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
         on conflict (user_id, lemma_key, sense_no) where kind = 'expression'
         do update set weakness = excluded.weakness, confused_with = excluded.confused_with, updated_at = now()`,
        [
          row.id,
          plan.userId,
          row.lemmaKey,
          row.senseNo,
          row.problem,
          row.weakness,
          row.confusedWith,
          row.noteZh,
          row.spoken,
          JSON.stringify(row.evidence),
          version,
          plan.model,
        ],
      )

const otherRow = (row, plan, version) =>
  query(
    `insert into learner_profile (id, user_id, kind, note_zh, members, evidence, prompt_version, model)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
     on conflict (id) do update set note_zh = excluded.note_zh, members = excluded.members,
       evidence = excluded.evidence, prompt_version = excluded.prompt_version, model = excluded.model,
       updated_at = now()
     where learner_profile.user_id = excluded.user_id and learner_profile.kind = excluded.kind`,
    [
      row.id,
      plan.userId,
      row.kind,
      row.noteZh,
      JSON.stringify(row.members),
      JSON.stringify(row.evidence),
      version,
      plan.model,
    ],
  )

export const rewriteStatements = (plan, version) => [
  ...plan.profileWrites.map(row =>
    row.kind === "expression" ? expressionRow(row, plan, version) : otherRow(row, plan, version),
  ),
  ...(plan.overview
    ? [
        query(
          `update mentor_notes set body = $1::jsonb, prompt_version = $2, updated_at = now()
           where id = $3 and user_id = $4 and kind = 'mentor_overview'`,
          [JSON.stringify(plan.overview), version, plan.overviewId, plan.userId],
        ),
      ]
    : []),
  ...plan.lessons.map(lesson =>
    query(
      `insert into mentor_lessons (id, user_id, overview_id, profile_id, body, prompt_version, model)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7)
       on conflict (overview_id, profile_id) do update set body = excluded.body,
         prompt_version = excluded.prompt_version, model = excluded.model
       where not exists (select 1 from mentor_practice_attempts where lesson_id = mentor_lessons.id)`,
      [lesson.id, plan.userId, plan.overviewId, lesson.profileId, JSON.stringify(lesson.body), version, plan.model],
    ),
  ),
  ...(plan.days ?? []).map(entry =>
    query(
      `update mentor_notes set body = $1::jsonb, prompt_version = $2, updated_at = now()
       where user_id = $3 and kind = 'day_summary' and period = $4`,
      [JSON.stringify(entry.body), entry.body.version, plan.userId, entry.day],
    ),
  ),
]

export const reportStatements = (report, userId, { weekVersion, dayVersion }) => {
  if (report?.mode !== "dry-run") throw new Error("--apply-from takes the report of a --dry-run rewrite")
  if (report.userId !== userId) throw new Error("the report is for another account than --user")
  if (report.error) throw new Error(`the report has an error: ${report.error}`)
  if (report.week?.problems?.length) throw new Error("the report's week failed its checks")
  if (report.week && report.week.userId !== userId)
    throw new Error("the report's week is for another account than --user")
  const days = (report.days ?? []).filter(entry => entry.write && !entry.failed)
  if ((report.days ?? []).length !== days.length) throw new Error("a day in the report failed")
  return [
    ...(report.week ? rewriteStatements(report.week, weekVersion) : []),
    ...rewriteStatements({ userId, profileWrites: [], overview: null, lessons: [], days }, dayVersion),
  ]
}
