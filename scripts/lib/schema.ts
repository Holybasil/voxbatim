/**
 * The database schema, as data.
 *
 * Pure: no network, no filesystem, no environment. `scripts/db-migrate.ts` is the only thing that
 * sends any of it anywhere, which is what makes the shape testable offline.
 *
 * Two properties are load-bearing and are pinned in `schema.test.ts`:
 *
 * - **Every statement carries IF NOT EXISTS.** The migration is specified as safe to run twice, and
 *   that promise lives here rather than in the runner.
 * - **`units_dedupe` matches `unitKey` in `src/lib/units-store.ts`**, COALESCE included. If the two
 *   disagree the migration writes duplicate rows and nothing anywhere reports it.
 *
 * `user_id` is an `accounts.id`: an opaque string nothing parses. An account first made through
 * Google keeps that Google `sub` as its id; one made through any other provider gets a random UUID.
 * Every query is scoped by it.
 *
 * **The first four tables are not the same kind of thing.** `units` holds what someone made — the
 * expressions they chose to keep, and the reason this project has a database at all.
 * `episode_progress` holds where the playhead was, which is a convenience: losing it costs a scrub,
 * losing a unit costs the thing itself. `episode_completions` holds the day someone said they were
 * done with an episode, and `episode_listening` how long they listened and when; both are closer to
 * `units` than to progress: nothing can recompute them.
 * Nothing on the reading path may depend on any of them, nor on the mentor's tables that follow.
 */

/** The one place each table name is written. */
export const ACCOUNTS_TABLE = "accounts"
export const IDENTITIES_TABLE = "account_identities"
export const UNITS_TABLE = "units"
export const PROGRESS_TABLE = "episode_progress"
export const COMPLETIONS_TABLE = "episode_completions"
export const LISTENING_TABLE = "episode_listening"
export const ANALYSES_TABLE = "sentence_analyses"
export const MESSAGES_TABLE = "mentor_messages"
export const MODEL_CALLS_TABLE = "model_calls"
export const LINKS_TABLE = "expression_links"
export const LINK_CHECKS_TABLE = "expression_link_checks"
export const REVIEW_CARDS_TABLE = "review_cards"
export const REVIEW_ATTEMPTS_TABLE = "review_attempts"
export const MENTOR_NOTES_TABLE = "mentor_notes"
export const LEARNER_PROFILE_TABLE = "learner_profile"
export const MENTOR_LESSONS_TABLE = "mentor_lessons"
export const MENTOR_SESSIONS_TABLE = "mentor_sessions"
export const MENTOR_CHAT_TABLE = "mentor_chat_messages"
export const MENTOR_PRACTICE_TABLE = "mentor_practice_attempts"
export const KNOWLEDGE_NOTES_TABLE = "knowledge_notes"
export const PUSH_SUBSCRIPTIONS_TABLE = "push_subscriptions"
export const SHADOW_ATTEMPTS_TABLE = "shadow_attempts"
export const SHADOW_ORIGINALS_TABLE = "shadow_originals"
export const MODEL_USAGE_TABLE = "model_usage"

/** Every table whose rows belong to one account through `user_id`. */
export const ACCOUNT_TABLES = [
  UNITS_TABLE,
  PROGRESS_TABLE,
  COMPLETIONS_TABLE,
  LISTENING_TABLE,
  ANALYSES_TABLE,
  MESSAGES_TABLE,
  MODEL_CALLS_TABLE,
  LINKS_TABLE,
  LINK_CHECKS_TABLE,
  REVIEW_CARDS_TABLE,
  REVIEW_ATTEMPTS_TABLE,
  MENTOR_NOTES_TABLE,
  LEARNER_PROFILE_TABLE,
  MENTOR_LESSONS_TABLE,
  MENTOR_SESSIONS_TABLE,
  MENTOR_CHAT_TABLE,
  MENTOR_PRACTICE_TABLE,
  KNOWLEDGE_NOTES_TABLE,
  PUSH_SUBSCRIPTIONS_TABLE,
  SHADOW_ATTEMPTS_TABLE,
  MODEL_USAGE_TABLE,
]

const LINKS_RELATION = `CHECK (relation IN ('near', 'related', 'confusable', 'contrast'))`
const MENTOR_NOTES_KIND = `CHECK (kind IN ('session_summary', 'daily_plan', 'profile_build', 'mentor_overview', 'day_summary'))`
const LEARNER_PROFILE_KIND = `CHECK (kind IN ('expression', 'pattern', 'goal', 'pronunciation', 'habit'))`
const LEARNER_PROFILE_WEAKNESS = `CHECK (weakness IN ('literal', 'confusion', 'context', 'nuance', 'usage', 'not_remembered'))`
const DAY_KEY = String.raw`'^\d{4}-\d{2}-\d{2}$'`

export type SchemaKind = "table" | "column" | "index" | "constraint"

export interface Statement {
  name: string
  kind: SchemaKind
  table: string
  sql: string
  definition?: string
}

const constraint = (table: string, name: string, definition: string): Statement => ({
  name,
  kind: "constraint",
  table,
  definition,
  sql: `ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition}`,
})

const check = (table: string, name: string, expression: string) => constraint(table, name, `CHECK (${expression})`)

const primaryKey = (table: string, name: string, columns: string): Statement => ({
  ...constraint(table, name, `PRIMARY KEY (${columns})`),
  sql: `ALTER TABLE ${table} ADD CONSTRAINT ${name} PRIMARY KEY USING INDEX ${name}`,
})

const ownedByAccount = (table: string) =>
  constraint(table, `${table}_account`, `FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE`)

/**
 * `kind` tells `--check` how to look the object up: a table lives in `information_schema.tables`,
 * an index in `pg_indexes`, a column added to an existing table in `information_schema.columns`,
 * a constraint in `pg_constraint`.
 * `name` is the Postgres object name, not a label — for a column, the column's own name. `table`
 * says which table the object is or belongs to, so the runner and the tests can group without
 * parsing SQL.
 *
 * Order matters — each table is created before the indexes that sit on it.
 */
export const STATEMENTS: Statement[] = [
  {
    name: "accounts",
    kind: "table",
    table: ACCOUNTS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS accounts (
  id         text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "account_identities",
    kind: "table",
    table: IDENTITIES_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS account_identities (
  provider         text NOT NULL,
  provider_user_id text NOT NULL,
  account_id       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_identities_key PRIMARY KEY (provider, provider_user_id),
  CONSTRAINT account_identities_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
)`,
  },
  {
    name: "account_identities_by_account",
    kind: "index",
    table: IDENTITIES_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS account_identities_by_account
  ON account_identities (account_id)`,
  },
  {
    name: "units",
    kind: "table",
    table: UNITS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS units (
  id            text PRIMARY KEY,
  user_id       text NOT NULL,
  kind          text NOT NULL,
  slug          text NOT NULL,
  selected_text text,
  sentence_text text NOT NULL,
  sentence_zh   text,

  lemma_key       text,
  lemma_display   text,
  pos             text,
  lexical_type    text,
  sense_zh        text,
  search_patterns jsonb,

  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
)`,
  },
  {
    /*
     * Deliberately not partial on deleted_at. A tombstone keeps occupying its key, so re-saving an
     * expression that was deleted updates that row back to life instead of inserting a second one
     * beside it — which is what a partial index here would allow, leaving the table with two rows
     * where the collection shows one.
     */
    name: "units_dedupe",
    kind: "index",
    table: UNITS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS units_dedupe
  ON units (user_id, kind, slug, sentence_text, COALESCE(selected_text, ''))`,
  },
  {
    name: "units_by_lemma",
    kind: "index",
    table: UNITS_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS units_by_lemma
  ON units (user_id, lemma_key) WHERE deleted_at IS NULL`,
  },
  {
    name: "sense_no",
    kind: "column",
    table: UNITS_TABLE,
    sql: `ALTER TABLE units ADD COLUMN IF NOT EXISTS sense_no integer NOT NULL DEFAULT 1`,
  },
  {
    name: "sense_pending",
    kind: "column",
    table: UNITS_TABLE,
    sql: `ALTER TABLE units ADD COLUMN IF NOT EXISTS sense_pending boolean NOT NULL DEFAULT false`,
  },
  {
    name: "content_source",
    kind: "column",
    table: UNITS_TABLE,
    sql: `ALTER TABLE units ADD COLUMN IF NOT EXISTS content_source text NOT NULL DEFAULT ''`,
  },
  {
    name: "content_updated_at",
    kind: "column",
    table: UNITS_TABLE,
    sql: `ALTER TABLE units ADD COLUMN IF NOT EXISTS content_updated_at timestamptz NOT NULL DEFAULT now()`,
  },
  {
    name: "sense_claimed_at",
    kind: "column",
    table: UNITS_TABLE,
    sql: `ALTER TABLE units ADD COLUMN IF NOT EXISTS sense_claimed_at timestamptz`,
  },
  {
    /*
     * Where the playhead was, per episode.
     *
     * Its own table rather than a column on `units`, because it is keyed by episode and `units` is
     * keyed by expression — one row per saved phrase, and an episode has many. Nothing joins them.
     *
     * No tombstone, and that asymmetry is the point. A deleted unit has to leave a mark or another
     * device's cache resurrects it; progress is last-write-wins by nature — two devices listening to
     * the same episode disagree constantly and the newer position is simply the right answer.
     *
     * `duration_seconds` is stored alongside so the home page can draw a bar without loading each
     * episode's metadata: the list JSON carries only a display string ("25m"), and parsing that back
     * into seconds would be inventing precision that was thrown away.
     */
    name: "episode_progress",
    kind: "table",
    table: PROGRESS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS episode_progress (
  user_id          text NOT NULL,
  slug             text NOT NULL,
  position_seconds double precision NOT NULL,
  duration_seconds double precision,
  updated_at       timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    /** The upsert target. One row per person per episode; a second would make "resume" ambiguous. */
    name: "episode_progress_key",
    kind: "index",
    table: PROGRESS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS episode_progress_key
  ON episode_progress (user_id, slug)`,
  },
  {
    name: "episode_completions",
    kind: "table",
    table: COMPLETIONS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS episode_completions (
  user_id     text NOT NULL,
  slug        text NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "episode_completions_key",
    kind: "index",
    table: COMPLETIONS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS episode_completions_key
  ON episode_completions (user_id, slug)`,
  },
  {
    name: "episode_listening",
    kind: "table",
    table: LISTENING_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS episode_listening (
  user_id     text NOT NULL,
  slug        text NOT NULL,
  seconds     double precision NOT NULL,
  listened_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "episode_listening_by_time",
    kind: "index",
    table: LISTENING_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS episode_listening_by_time
  ON episode_listening (user_id, listened_at)`,
  },
  {
    name: "id",
    kind: "column",
    table: LISTENING_TABLE,
    sql: `ALTER TABLE episode_listening ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid()`,
  },
  {
    name: "sentence_analyses",
    kind: "table",
    table: ANALYSES_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS sentence_analyses (
  user_id        text NOT NULL,
  slug           text NOT NULL,
  sentence_text  text NOT NULL,
  status         text NOT NULL,
  model          text,
  prompt_version integer NOT NULL,
  body           jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "sentence_analyses_key",
    kind: "index",
    table: ANALYSES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS sentence_analyses_key
  ON sentence_analyses (user_id, slug, sentence_text)`,
  },
  {
    name: "mentor_messages",
    kind: "table",
    table: MESSAGES_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_messages (
  id            text PRIMARY KEY,
  user_id       text NOT NULL,
  slug          text NOT NULL,
  sentence_text text NOT NULL,
  role          text NOT NULL,
  content       text NOT NULL,
  body          jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "mentor_messages_by_sentence",
    kind: "index",
    table: MESSAGES_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS mentor_messages_by_sentence
  ON mentor_messages (user_id, slug, sentence_text, created_at)`,
  },
  {
    name: "model_calls",
    kind: "table",
    table: MODEL_CALLS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS model_calls (
  user_id text NOT NULL,
  day     date NOT NULL,
  count   integer NOT NULL
)`,
  },
  {
    name: "model_calls_key",
    kind: "index",
    table: MODEL_CALLS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS model_calls_key
  ON model_calls (user_id, day)`,
  },
  {
    name: "expression_links",
    kind: "table",
    table: LINKS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS expression_links (
  user_id    text NOT NULL,
  lemma_a    text NOT NULL,
  lemma_b    text NOT NULL,
  relation   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expression_links_ordered CHECK (lemma_a COLLATE "C" < lemma_b COLLATE "C"),
  CONSTRAINT expression_links_relation ${LINKS_RELATION}
)`,
  },
  {
    name: "expression_links_relation",
    kind: "constraint",
    table: LINKS_TABLE,
    definition: LINKS_RELATION,
    sql: `ALTER TABLE expression_links ADD CONSTRAINT expression_links_relation ${LINKS_RELATION}`,
  },
  ...["note_for_a text", "note_for_b text", "rank_for_a integer", "rank_for_b integer"].map((column): Statement => ({
    name: column.split(" ")[0],
    kind: "column",
    table: LINKS_TABLE,
    sql: `ALTER TABLE expression_links ADD COLUMN IF NOT EXISTS ${column}`,
  })),
  {
    name: "expression_links_key",
    kind: "index",
    table: LINKS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS expression_links_key
  ON expression_links (user_id, lemma_a, lemma_b)`,
  },
  {
    name: "expression_link_checks",
    kind: "table",
    table: LINK_CHECKS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS expression_link_checks (
  user_id    text NOT NULL,
  lemma_key  text NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "expression_link_checks_key",
    kind: "index",
    table: LINK_CHECKS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS expression_link_checks_key
  ON expression_link_checks (user_id, lemma_key)`,
  },
  {
    name: "review_cards",
    kind: "table",
    table: REVIEW_CARDS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS review_cards (
  user_id             text NOT NULL,
  lemma_key           text NOT NULL,
  sense_no            integer NOT NULL,
  card                jsonb NOT NULL,
  due                 timestamptz NOT NULL,
  state               smallint NOT NULL,
  lapses              integer NOT NULL,
  suspended           boolean NOT NULL DEFAULT false,
  row_version         integer NOT NULL DEFAULT 0,
  fsrs_params_version integer NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_cards_state CHECK (state BETWEEN 0 AND 3)
)`,
  },
  {
    name: "review_cards_key",
    kind: "index",
    table: REVIEW_CARDS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS review_cards_key
  ON review_cards (user_id, lemma_key, sense_no)`,
  },
  {
    name: "review_attempts",
    kind: "table",
    table: REVIEW_ATTEMPTS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS review_attempts (
  id             text PRIMARY KEY,
  user_id        text NOT NULL,
  session_id     text NOT NULL,
  source         text NOT NULL,
  slug           text,
  sentence_text  text NOT NULL,
  span           text,
  unit_id        text,
  lemma_key      text NOT NULL,
  sense_no       integer NOT NULL,
  kind           text NOT NULL,
  answer         text,
  text_shown     boolean NOT NULL DEFAULT false,
  replays        integer NOT NULL DEFAULT 0,
  heard          text,
  grade_status   text,
  mentor_grade   smallint,
  grade          smallint,
  grade_by       text,
  prompt_version integer,
  feedback       jsonb,
  reference_zh   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  applied_at     timestamptz,
  CONSTRAINT review_attempts_source CHECK (source IN ('own', 'library', 'generated')),
  CONSTRAINT review_attempts_kind CHECK (kind IN ('translate', 'cloze', 'shadow')),
  CONSTRAINT review_attempts_heard CHECK (heard IN ('missed', 'not_understood', 'understood')),
  CONSTRAINT review_attempts_grade_status CHECK (grade_status IN ('pending', 'done', 'failed')),
  CONSTRAINT review_attempts_mentor_grade CHECK (mentor_grade BETWEEN 1 AND 3),
  CONSTRAINT review_attempts_grade CHECK (grade BETWEEN 1 AND 4),
  CONSTRAINT review_attempts_grade_by CHECK (grade_by IN ('mentor', 'machine', 'user'))
)`,
  },
  {
    name: "interval_before",
    kind: "column",
    table: REVIEW_ATTEMPTS_TABLE,
    sql: `ALTER TABLE review_attempts ADD COLUMN IF NOT EXISTS interval_before real NOT NULL DEFAULT -1`,
  },
  {
    name: "interval_after",
    kind: "column",
    table: REVIEW_ATTEMPTS_TABLE,
    sql: `ALTER TABLE review_attempts ADD COLUMN IF NOT EXISTS interval_after real NOT NULL DEFAULT -1`,
  },
  {
    name: "review_attempts_by_card",
    kind: "index",
    table: REVIEW_ATTEMPTS_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS review_attempts_by_card
  ON review_attempts (user_id, lemma_key, sense_no, applied_at)`,
  },
  {
    name: "review_attempts_by_session",
    kind: "index",
    table: REVIEW_ATTEMPTS_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS review_attempts_by_session
  ON review_attempts (user_id, session_id)`,
  },
  {
    name: "mentor_notes",
    kind: "table",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_notes (
  id             text PRIMARY KEY,
  user_id        text NOT NULL,
  kind           text NOT NULL,
  period         text NOT NULL,
  status         text NOT NULL,
  body           jsonb,
  prompt_version integer,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mentor_notes_kind ${MENTOR_NOTES_KIND},
  CONSTRAINT mentor_notes_status CHECK (status IN ('pending', 'done', 'failed'))
)`,
  },
  {
    name: "mentor_notes_kind",
    kind: "constraint",
    table: MENTOR_NOTES_TABLE,
    definition: MENTOR_NOTES_KIND,
    sql: `ALTER TABLE mentor_notes ADD CONSTRAINT mentor_notes_kind ${MENTOR_NOTES_KIND}`,
  },
  {
    name: "seen_at",
    kind: "column",
    table: MENTOR_NOTES_TABLE,
    sql: `ALTER TABLE mentor_notes ADD COLUMN IF NOT EXISTS seen_at timestamptz`,
  },
  {
    name: "pushed_at",
    kind: "column",
    table: MENTOR_NOTES_TABLE,
    sql: `ALTER TABLE mentor_notes ADD COLUMN IF NOT EXISTS pushed_at timestamptz`,
  },
  {
    name: "mentor_notes_session_summary_key",
    kind: "index",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_notes_session_summary_key
  ON mentor_notes (user_id, kind, period) WHERE kind = 'session_summary'`,
  },
  {
    name: "mentor_notes_profile_build_key",
    kind: "index",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_notes_profile_build_key
  ON mentor_notes (user_id, kind, period) WHERE kind = 'profile_build'`,
  },
  {
    name: "mentor_notes_overview_key",
    kind: "index",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_notes_overview_key
  ON mentor_notes (user_id, kind, period) WHERE kind = 'mentor_overview'`,
  },
  {
    name: "mentor_notes_day_summary_key",
    kind: "index",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_notes_day_summary_key
  ON mentor_notes (user_id, kind, period) WHERE kind = 'day_summary'`,
  },
  {
    name: "mentor_notes_day_plan_key",
    kind: "index",
    table: MENTOR_NOTES_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_notes_day_plan_key
  ON mentor_notes (user_id, kind, period) WHERE kind = 'daily_plan'`,
  },
  {
    name: "consulted",
    kind: "column",
    table: ANALYSES_TABLE,
    sql: `ALTER TABLE sentence_analyses ADD COLUMN IF NOT EXISTS consulted jsonb`,
  },
  {
    name: "learner_profile",
    kind: "table",
    table: LEARNER_PROFILE_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS learner_profile (
  id             text PRIMARY KEY,
  user_id        text NOT NULL,
  kind           text NOT NULL,
  lemma_key      text,
  sense_no       integer,
  problem        text,
  note_zh        text NOT NULL,
  members        jsonb,
  spoken         boolean,
  evidence       jsonb NOT NULL,
  prompt_version integer,
  model          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  retired_at     timestamptz,
  weakness       text,
  confused_with  text,
  CONSTRAINT learner_profile_kind ${LEARNER_PROFILE_KIND},
  CONSTRAINT learner_profile_weakness ${LEARNER_PROFILE_WEAKNESS},
  CONSTRAINT learner_profile_problem CHECK (problem IN ('missed', 'not_understood', 'misread')),
  CONSTRAINT learner_profile_lemma CHECK ((kind = 'expression') = (lemma_key IS NOT NULL AND sense_no IS NOT NULL))
)`,
  },
  {
    name: "learner_profile_expression_key",
    kind: "index",
    table: LEARNER_PROFILE_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS learner_profile_expression_key
  ON learner_profile (user_id, lemma_key, sense_no) WHERE kind = 'expression'`,
  },
  {
    name: "learner_profile_goal_key",
    kind: "index",
    table: LEARNER_PROFILE_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS learner_profile_goal_key
  ON learner_profile (user_id) WHERE kind = 'goal' AND retired_at IS NULL`,
  },
  {
    name: "weakness",
    kind: "column",
    table: LEARNER_PROFILE_TABLE,
    sql: `ALTER TABLE learner_profile ADD COLUMN IF NOT EXISTS weakness text`,
  },
  {
    name: "confused_with",
    kind: "column",
    table: LEARNER_PROFILE_TABLE,
    sql: `ALTER TABLE learner_profile ADD COLUMN IF NOT EXISTS confused_with text`,
  },
  {
    name: "learner_profile_kind",
    kind: "constraint",
    table: LEARNER_PROFILE_TABLE,
    definition: LEARNER_PROFILE_KIND,
    sql: `ALTER TABLE learner_profile ADD CONSTRAINT learner_profile_kind ${LEARNER_PROFILE_KIND}`,
  },
  {
    name: "learner_profile_weakness",
    kind: "constraint",
    table: LEARNER_PROFILE_TABLE,
    definition: LEARNER_PROFILE_WEAKNESS,
    sql: `ALTER TABLE learner_profile ADD CONSTRAINT learner_profile_weakness ${LEARNER_PROFILE_WEAKNESS}`,
  },
  {
    name: "mentor_lessons",
    kind: "table",
    table: MENTOR_LESSONS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_lessons (
  id             text PRIMARY KEY,
  user_id        text NOT NULL,
  overview_id    text NOT NULL,
  profile_id     text NOT NULL,
  body           jsonb NOT NULL,
  prompt_version integer,
  model          text,
  created_at     timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "mentor_lessons_key",
    kind: "index",
    table: MENTOR_LESSONS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_lessons_key
  ON mentor_lessons (overview_id, profile_id)`,
  },
  {
    name: "mentor_sessions",
    kind: "table",
    table: MENTOR_SESSIONS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_sessions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  kind       text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  CONSTRAINT mentor_sessions_kind CHECK (kind IN ('main', 'practice'))
)`,
  },
  {
    name: "mentor_chat_messages",
    kind: "table",
    table: MENTOR_CHAT_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_chat_messages (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  session_id text NOT NULL,
  role       text NOT NULL,
  body       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mentor_chat_messages_role CHECK (role IN ('user', 'mentor'))
)`,
  },
  {
    name: "mentor_chat_messages_by_session",
    kind: "index",
    table: MENTOR_CHAT_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS mentor_chat_messages_by_session
  ON mentor_chat_messages (user_id, session_id, created_at)`,
  },
  {
    name: "mentor_practice_attempts",
    kind: "table",
    table: MENTOR_PRACTICE_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS mentor_practice_attempts (
  id          text PRIMARY KEY,
  user_id     text NOT NULL,
  session_id  text NOT NULL,
  lesson_id   text NOT NULL,
  question_id text NOT NULL,
  answer      jsonb NOT NULL,
  correct     boolean NOT NULL,
  answered_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "mentor_practice_attempts_key",
    kind: "index",
    table: MENTOR_PRACTICE_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS mentor_practice_attempts_key
  ON mentor_practice_attempts (lesson_id, question_id)`,
  },
  {
    name: "mentor_practice_attempts_by_time",
    kind: "index",
    table: MENTOR_PRACTICE_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS mentor_practice_attempts_by_time
  ON mentor_practice_attempts (user_id, answered_at)`,
  },
  {
    name: "knowledge_notes",
    kind: "table",
    table: KNOWLEDGE_NOTES_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS knowledge_notes (
  id               text PRIMARY KEY,
  user_id          text NOT NULL,
  slug             text NOT NULL,
  first_occurrence integer NOT NULL DEFAULT 0,
  lines            jsonb NOT NULL,
  body             text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
)`,
  },
  {
    name: "knowledge_notes_by_user",
    kind: "index",
    table: KNOWLEDGE_NOTES_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS knowledge_notes_by_user
  ON knowledge_notes (user_id, created_at) WHERE deleted_at IS NULL`,
  },
  {
    name: "push_subscriptions",
    kind: "table",
    table: PUSH_SUBSCRIPTIONS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS push_subscriptions (
  id              text PRIMARY KEY,
  user_id         text NOT NULL,
  endpoint        text NOT NULL,
  p256dh          text NOT NULL,
  auth            text NOT NULL,
  origin          text NOT NULL,
  device          text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  last_push_id    text,
  last_sent_at    timestamptz,
  last_receipt_at timestamptz,
  last_error      text
)`,
  },
  {
    name: "push_subscriptions_endpoint_key",
    kind: "index",
    table: PUSH_SUBSCRIPTIONS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key
  ON push_subscriptions (endpoint)`,
  },
  {
    name: "push_subscriptions_by_user",
    kind: "index",
    table: PUSH_SUBSCRIPTIONS_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS push_subscriptions_by_user
  ON push_subscriptions (user_id)`,
  },
  {
    name: "shadow_attempts",
    kind: "table",
    table: SHADOW_ATTEMPTS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS shadow_attempts (
  id            text PRIMARY KEY,
  user_id       text NOT NULL,
  slug          text NOT NULL,
  sentence_text text NOT NULL,
  score         real NOT NULL,
  pron          real,
  accuracy      real,
  fluency       real,
  completeness  real,
  prosody       real,
  words         jsonb NOT NULL,
  audio_ms      integer NOT NULL,
  raw           jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "shadow_attempts_by_time",
    kind: "index",
    table: SHADOW_ATTEMPTS_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS shadow_attempts_by_time
  ON shadow_attempts (user_id, created_at)`,
  },
  {
    name: "shadow_originals",
    kind: "table",
    table: SHADOW_ORIGINALS_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS shadow_originals (
  slug          text NOT NULL,
  sentence_text text NOT NULL,
  result        jsonb NOT NULL,
  audio_ms      integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    name: "shadow_originals_key",
    kind: "index",
    table: SHADOW_ORIGINALS_TABLE,
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS shadow_originals_key
  ON shadow_originals (slug, sentence_text)`,
  },
  {
    name: "model_usage",
    kind: "table",
    table: MODEL_USAGE_TABLE,
    sql: `CREATE TABLE IF NOT EXISTS model_usage (
  id                 text PRIMARY KEY,
  user_id            text NOT NULL,
  kind               text NOT NULL,
  model              text NOT NULL,
  stop_reason        text,
  input_tokens       integer NOT NULL,
  output_tokens      integer,
  cache_write_tokens integer NOT NULL,
  cache_read_tokens  integer NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
)`,
  },
  ...["setup_ms", "first_text_ms", "first_visible_ms"].map((name): Statement => ({
    name,
    kind: "column",
    table: MODEL_USAGE_TABLE,
    sql: `ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS ${name} integer`,
  })),
  {
    name: "model_usage_by_time",
    kind: "index",
    table: MODEL_USAGE_TABLE,
    sql: `CREATE INDEX IF NOT EXISTS model_usage_by_time
  ON model_usage (created_at)`,
  },

  primaryKey(PROGRESS_TABLE, "episode_progress_key", "user_id, slug"),
  primaryKey(COMPLETIONS_TABLE, "episode_completions_key", "user_id, slug"),
  primaryKey(ANALYSES_TABLE, "sentence_analyses_key", "user_id, slug, sentence_text"),
  primaryKey(MODEL_CALLS_TABLE, "model_calls_key", "user_id, day"),
  primaryKey(LINKS_TABLE, "expression_links_key", "user_id, lemma_a, lemma_b"),
  primaryKey(LINK_CHECKS_TABLE, "expression_link_checks_key", "user_id, lemma_key"),
  primaryKey(REVIEW_CARDS_TABLE, "review_cards_key", "user_id, lemma_key, sense_no"),
  primaryKey(SHADOW_ORIGINALS_TABLE, "shadow_originals_key", "slug, sentence_text"),
  {
    ...constraint(LISTENING_TABLE, "episode_listening_pkey", "PRIMARY KEY (id)"),
    sql: `ALTER TABLE episode_listening ADD CONSTRAINT episode_listening_pkey PRIMARY KEY (id)`,
  },

  check(ANALYSES_TABLE, "sentence_analyses_status", "status IN ('pending', 'done', 'failed')"),
  check(MESSAGES_TABLE, "mentor_messages_role", "role IN ('user', 'assistant')"),
  check(UNITS_TABLE, "units_kind", "kind IN ('sentence', 'selection')"),
  check(UNITS_TABLE, "units_sense_no", "sense_no >= 1"),
  check(UNITS_TABLE, "units_search_patterns", "search_patterns IS NULL OR jsonb_typeof(search_patterns) = 'array'"),
  check(REVIEW_CARDS_TABLE, "review_cards_sense_no", "sense_no >= 1"),
  check(REVIEW_CARDS_TABLE, "review_cards_card", "jsonb_typeof(card -> 'scheduledDays') = 'number'"),
  check(
    KNOWLEDGE_NOTES_TABLE,
    "knowledge_notes_lines",
    "jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0",
  ),
  check(REVIEW_ATTEMPTS_TABLE, "review_attempts_session", `session_id ~ ${DAY_KEY}`),
  check(MENTOR_NOTES_TABLE, "mentor_notes_period", `period ~ ${DAY_KEY}`),

  ...ACCOUNT_TABLES.map(ownedByAccount),
  constraint(
    MENTOR_LESSONS_TABLE,
    "mentor_lessons_overview",
    "FOREIGN KEY (overview_id) REFERENCES mentor_notes(id) ON DELETE CASCADE",
  ),
]

const outsideQuotes = (text, transform) =>
  text
    .split(/('(?:[^']|'')*')/)
    .map((part, i) => (i % 2 === 1 ? part : transform(part)))
    .join("")

export const normalizeConstraintDefinition = definition =>
  outsideQuotes(definition.replace(/'(-?\d+(?:\.\d+)?)'::[a-z_]+/g, "$1"), part =>
    part
      .toLowerCase()
      .replace(/\bnot valid\b/g, "")
      .replace(/(\w+)\s+between\s+(-?[\w.]+)\s+and\s+(-?[\w.]+)/g, "$1 >= $2 and $1 <= $3")
      .replace(/::[a-z_]+(\[\])?/g, "")
      .replace(/\s+/g, "")
      .replace(/=any\(array\[/g, "in(")
      .replace(/[()[\]]/g, ""),
  )
