import { answerIdOf } from "./ask-phase"
import type { AnswerStore } from "./ask-stop"
import type { Sql } from "./db"

export interface AnswerTable<M> {
  name: "mentor_messages" | "mentor_chat_messages"
  text: string
  stoppedAs: (text: string) => string
  columns: string
  owner: Record<string, string>
  answerRole: "assistant" | "mentor"
  toMessage: (row: Record<string, unknown>) => M
}

interface NewRow {
  id: string
  role: string
  text: string
  body: Record<string, unknown> | null
}

export type StopOutcome<M> = { state: "dropped" } | { state: "stopping" } | { state: "stopped" | "done"; messages: M[] }

interface Marks {
  writing?: unknown
  dropped?: unknown
  stopped?: unknown
}

const marksOf = (row: Record<string, unknown> | undefined) => (row?.body ?? {}) as Marks

export const isUnshown = (body: unknown) => {
  const { writing, dropped } = (body ?? {}) as Marks
  return writing === true || dropped === true
}

export const SHOWN = "body->>'writing' is null and body->>'dropped' is null"

const insertRow = async <M>(
  sql: Sql,
  table: AnswerTable<M>,
  userId: string,
  { id, role, text, body }: NewRow,
  onConflict: string,
) => {
  const values: Record<string, unknown> = {
    id,
    user_id: userId,
    ...table.owner,
    role,
    ...(table.name === "mentor_messages"
      ? { content: text, body: body && JSON.stringify(body) }
      : { body: JSON.stringify({ text, ...body }) }),
  }
  const names = Object.keys(values)
  const rows = await sql.query(
    `insert into ${table.name} (${names.join(", ")}) values (${names.map((_, at) => `$${at + 1}`).join(", ")})
     on conflict (id) ${onConflict} returning ${table.columns}`,
    Object.values(values),
  )
  return rows[0]
}

export const putRow = async <M>(sql: Sql, table: AnswerTable<M>, userId: string, row: NewRow): Promise<M | null> => {
  const fields =
    table.name === "mentor_messages" ? "content = excluded.content, body = excluded.body" : "body = excluded.body"
  const stored = await insertRow(
    sql,
    table,
    userId,
    row,
    `do update set ${fields} where ${table.name}.user_id = excluded.user_id and ${table.name}.body->>'writing' = 'true'`,
  )
  return stored ? table.toMessage(stored) : null
}

const placeMarker = async <M>(
  sql: Sql,
  table: AnswerTable<M>,
  userId: string,
  id: string,
  body: { writing: true } | { dropped: true },
) => {
  const row = { id: answerIdOf(id), role: table.answerRole, text: "", body }
  return (await insertRow(sql, table, userId, row, "do nothing")) !== undefined
}

const dropStoppedQuestion = <M>(sql: Sql, table: AnswerTable<M>, userId: string, id: string) =>
  sql.query(
    `with gone as (
       delete from ${table.name} where id = $1 and user_id = $2 and role = 'user' returning created_at
     )
     update model_calls set count = model_calls.count - 1 from gone
     where model_calls.user_id = $2 and model_calls.day = (gone.created_at at time zone 'UTC')::date
       and model_calls.count > 0`,
    [id, userId],
  )

export const answerStore = <M>(sql: Sql, table: AnswerTable<M>, userId: string, id: string): AnswerStore<M> => {
  const answerRow = async () => {
    const rows = await sql.query(`select ${table.columns} from ${table.name} where id = $1 and user_id = $2`, [
      answerIdOf(id),
      userId,
    ])
    return rows[0]
  }
  return {
    isStopped: async () => {
      const { stopped, dropped } = marksOf(await answerRow())
      return dropped === true ? "dropped" : stopped === true ? "stopped" : null
    },
    claim: () => placeMarker(sql, table, userId, id, { writing: true }),
    finish: (text, body) => putRow(sql, table, userId, { id: answerIdOf(id), role: table.answerRole, text, body }),
    finished: async () => {
      const row = await answerRow()
      const { writing, stopped, dropped } = marksOf(row)
      return row && !writing && !stopped && !dropped ? table.toMessage(row) : null
    },
    settleStopped: async sent => {
      const rows = await sql.query(
        `update ${table.name} set ${table.stoppedAs(`case when ${table.text} = '' then $3::text else ${table.text} end`)}
         where id = $1 and user_id = $2 and body->>'stopped' = 'true' returning ${table.columns}`,
        [answerIdOf(id), userId, sent],
      )
      return rows[0] ? table.toMessage(rows[0]) : null
    },
    drop: async () => {
      await dropStoppedQuestion(sql, table, userId, id)
      await sql.query(`delete from ${table.name} where id = $1 and user_id = $2 and body->>'dropped' = 'true'`, [
        answerIdOf(id),
        userId,
      ])
    },
    fail: async refund => {
      await sql.query(
        `with marker as (
           delete from ${table.name} where id = $1 and user_id = $3 and body->>'writing' = 'true' returning id
         ), gone as (
           delete from ${table.name} where id = $2 and user_id = $3 and role = 'user'
             and (exists (select 1 from marker)
               or not exists (select 1 from ${table.name} answer where answer.id = $1))
           returning created_at
         )
         update model_calls set count = model_calls.count - 1 from gone
         where $4::boolean and model_calls.user_id = $3
           and model_calls.day = (gone.created_at at time zone 'UTC')::date and model_calls.count > 0`,
        [answerIdOf(id), id, userId, refund],
      )
    },
  }
}

export const stopAnswer = async <M>(
  sql: Sql,
  table: AnswerTable<M>,
  userId: string,
  id: string,
  text: string,
): Promise<StopOutcome<M>> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    await sql.query(
      `update ${table.name} set ${table.stoppedAs("$3::text")}
       where id = $1 and user_id = $2 and body->>'writing' = 'true'`,
      [answerIdOf(id), userId, text],
    )
    if (await placeMarker(sql, table, userId, id, { dropped: true })) {
      await dropStoppedQuestion(sql, table, userId, id)
      return { state: "dropped" }
    }
    const rows = await sql.query(
      `select ${table.columns}, ${table.text} as text from ${table.name}
       where id = any($1::text[]) and user_id = $2`,
      [[id, answerIdOf(id)], userId],
    )
    const answer = rows.find(row => row.role === table.answerRole)
    const { writing, dropped, stopped } = marksOf(answer)
    if (!answer || writing === true) continue
    if (dropped === true) {
      await dropStoppedQuestion(sql, table, userId, id)
      return { state: "dropped" }
    }
    if (stopped === true && answer.text === "") return { state: "stopping" }
    const question = rows.filter(row => row.role === "user")
    return { state: stopped === true ? "stopped" : "done", messages: [...question, answer].map(table.toMessage) }
  }
  throw new Error("the answer kept changing while it was being stopped")
}
