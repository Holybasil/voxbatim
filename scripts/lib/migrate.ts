import type { NeonQueryFunction } from "@neondatabase/serverless"

import {
  type Catalog,
  type DeclaredConstraint,
  type StoredColumn,
  type StoredConstraint,
  type StoredIndex,
  declaredSchema,
  sameDefinition,
  schemaDifferences,
  violationsQuery,
} from "./schema-diff.ts"
import { STATEMENTS } from "./schema.ts"

type Sql = NeonQueryFunction<false, false>

const CATALOG = [
  `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')`,
  `select c.relname as table, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull as not_null, pg_get_expr(d.adbin, d.adrelid) as default_value
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped`,
  `select tablename as table, indexname as name, indexdef as definition from pg_indexes where schemaname = 'public'`,
  `select t.relname as table, c.conname as name, c.contype as type, pg_get_constraintdef(c.oid) as definition,
      c.convalidated as validated
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and c.contype in ('c', 'f', 'p', 'u', 'x')`,
]

export const readCatalog = async (sql: Sql): Promise<Catalog> => {
  const [tables, columns, indexes, constraints] = await sql.transaction(
    CATALOG.map(text => sql.query(text)),
    { isolationLevel: "RepeatableRead", readOnly: true },
  )
  const names = new Set<string>(tables.map(row => row.name))
  return {
    tables: names,
    columns: new Map<string, StoredColumn>(
      columns.map(row => [
        `${row.table}.${row.name}`,
        { type: row.type, notNull: row.not_null, default: row.default_value },
      ]),
    ),
    indexes: new Map<string, StoredIndex>(
      indexes.map(row => [row.name, { table: row.table, definition: row.definition }]),
    ),
    constraints: new Map<string, StoredConstraint>(
      constraints.map(row => [
        row.name,
        { table: row.table, type: row.type, definition: row.definition, validated: row.validated },
      ]),
    ),
  }
}

const countViolations = async (sql: Sql, constraint: DeclaredConstraint) => {
  const query = violationsQuery(constraint)
  if (!query) return null
  const [row] = await sql.query(query)
  return row.n
}

/**
 * `--check`: what differs, one line each, with the number of rows behind every constraint that is
 * not validated. Reads only.
 */
export const check = async (sql: Sql) => {
  const catalog = await readCatalog(sql)
  const declared = declaredSchema()
  const differences = schemaDifferences(catalog, declared)
  const lines: string[] = []
  for (const line of differences) {
    const unvalidated = line.match(/^constraint (\w+): not validated$/)
    if (!unvalidated) {
      lines.push(line)
      continue
    }
    const count = await countViolations(sql, declared.constraints.get(unvalidated[1])!)
    lines.push(count === null ? line : `${line}: ${count} row(s) violate it`)
  }
  return lines
}

const addSql = (constraint: DeclaredConstraint) =>
  constraint.type === "p"
    ? (constraint.sql ?? `ALTER TABLE ${constraint.table} ADD CONSTRAINT ${constraint.name} ${constraint.definition}`)
    : `ALTER TABLE ${constraint.table} ADD CONSTRAINT ${constraint.name} ${constraint.definition} NOT VALID`

/**
 * Create what is missing, in the order a half-finished earlier run can always resume from: tables,
 * columns and indexes, then constraints. A CHECK or FOREIGN KEY is added NOT VALID and
 * validated in a second statement, so a row that breaks it is reported and stays where it is.
 */
export const migrate = async (sql: Sql, { log = () => {} }: { log?: (line: string) => void } = {}) => {
  const failures: string[] = []
  let catalog = await readCatalog(sql)

  for (const statement of STATEMENTS) {
    const present =
      statement.kind === "table"
        ? catalog.tables.has(statement.table)
        : statement.kind === "column"
          ? catalog.columns.has(`${statement.table}.${statement.name}`)
          : statement.kind === "index"
            ? catalog.indexes.has(statement.name)
            : true
    if (present) continue
    await sql.query(statement.sql)
    log(`applied: ${statement.kind} ${statement.name}`)
  }

  catalog = await readCatalog(sql)
  for (const constraint of declaredSchema().constraints.values()) {
    if (!catalog.tables.has(constraint.table)) continue
    const stored = catalog.constraints.get(constraint.name)
    if (!stored) {
      await sql.query(addSql(constraint))
      log(`applied: constraint ${constraint.name}`)
    } else if (!sameDefinition(stored.definition, constraint.definition)) {
      if (constraint.type !== "c") {
        failures.push(`constraint ${constraint.name}: stored ${stored.definition}; not replaced automatically`)
        continue
      }
      await sql.transaction([
        sql.query(`ALTER TABLE ${constraint.table} DROP CONSTRAINT IF EXISTS ${constraint.name}`),
        sql.query(addSql(constraint)),
      ])
      log(`applied: constraint ${constraint.name} replaced`)
    } else if (stored.validated) {
      continue
    }
    if (constraint.type === "p") continue
    try {
      await sql.query(`ALTER TABLE ${constraint.table} VALIDATE CONSTRAINT ${constraint.name}`)
      log(`applied: constraint ${constraint.name} validated`)
    } catch {
      const count = await countViolations(sql, constraint)
      failures.push(`constraint ${constraint.name}: not validated, ${count ?? "some"} row(s) violate it`)
    }
  }

  return failures
}
