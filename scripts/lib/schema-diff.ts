import { STATEMENTS, type Statement, normalizeConstraintDefinition } from "./schema.ts"

export interface StoredColumn {
  type: string
  notNull: boolean
  default: string | null
}

export interface StoredIndex {
  table: string
  definition: string
}

export interface StoredConstraint {
  table: string
  type: string
  definition: string
  validated: boolean
}

export interface Catalog {
  tables: Set<string>
  columns: Map<string, StoredColumn>
  indexes: Map<string, StoredIndex>
  constraints: Map<string, StoredConstraint>
}

interface DeclaredColumn {
  table: string
  name: string
  type: string
  notNull: boolean
  default: string | null
  primary: boolean
}

interface DeclaredIndex {
  table: string
  name: string
  definition: string
}

export interface DeclaredConstraint {
  table: string
  name: string
  definition: string
  type: string
  sql: string | null
}

interface DeclaredSchema {
  tables: Set<string>
  columns: Map<string, DeclaredColumn>
  indexes: Map<string, DeclaredIndex>
  constraints: Map<string, DeclaredConstraint>
}

const TYPE_NAMES: Record<string, string> = {
  timestamptz: "timestamp with time zone",
  int: "integer",
  int4: "integer",
  int2: "smallint",
  bool: "boolean",
  float8: "double precision",
  float4: "real",
}

export const normalizeType = (type: string) => {
  const lower = type.trim().toLowerCase().replace(/\s+/g, " ")
  return TYPE_NAMES[lower] ?? lower
}

const outsideQuotes = (text: string, transform: (part: string) => string) =>
  text
    .split(/('(?:[^']|'')*')/)
    .map((part, i) => (i % 2 === 1 ? part : transform(part)))
    .join("")

export const normalizeDefault = (value: string | null | undefined) => {
  if (value === null || value === undefined) return null
  const bare = outsideQuotes(value, part => part.toLowerCase().replace(/::[a-z_][a-z0-9_ ]*(\[\])?/g, "")).trim()
  const number = bare.match(/^'(-?\d+(?:\.\d+)?)'$/)
  return (number ? number[1] : bare).replace(/\s+/g, "")
}

export const normalizeIndexDefinition = (definition: string) =>
  normalizeConstraintDefinition(
    definition
      .replace(/\bIF NOT EXISTS\b/i, "")
      .replace(/\bON (ONLY )?public\./i, "ON ")
      .replace(/\bUSING btree\b/i, ""),
  )

const constraintType = (definition: string) =>
  /^CHECK\b/i.test(definition)
    ? "c"
    : /^FOREIGN KEY\b/i.test(definition)
      ? "f"
      : /^PRIMARY KEY\b/i.test(definition)
        ? "p"
        : /^UNIQUE\b/i.test(definition)
          ? "u"
          : "x"

export const parseColumn = (line: string): Omit<DeclaredColumn, "table"> | null => {
  const match = line
    .trim()
    .replace(/,$/, "")
    .match(/^([a-z_][a-z0-9_]*)\s+(.+)$/)
  if (!match) return null
  let rest = match[2]
  const primary = /\bPRIMARY KEY\b/.test(rest)
  rest = rest.replace(/\s*\bPRIMARY KEY\b/, "")
  const defaultMatch = rest.match(/\s+DEFAULT\s+(.+)$/)
  if (defaultMatch) rest = rest.slice(0, defaultMatch.index)
  const notNull = primary || /\bNOT NULL\b/.test(rest)
  rest = rest.replace(/\s*\bNOT NULL\b/, "")
  return {
    name: match[1],
    type: normalizeType(rest),
    notNull,
    default: defaultMatch ? normalizeDefault(defaultMatch[1]) : null,
    primary,
  }
}

const tableBody = (sql: string) => sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(")"))

export const declaredSchema = (statements: Statement[] = STATEMENTS): DeclaredSchema => {
  const tables = new Set<string>()
  const columns = new Map<string, DeclaredColumn>()
  const indexes = new Map<string, DeclaredIndex>()
  const constraints = new Map<string, DeclaredConstraint>()

  const addConstraint = (table: string, name: string, definition: string, sql: string | null = null) =>
    constraints.set(name, { table, name, definition, type: constraintType(definition), sql })

  for (const statement of statements) {
    if (statement.kind === "table") {
      tables.add(statement.table)
      for (const line of tableBody(statement.sql).split("\n")) {
        const trimmed = line.trim().replace(/,$/, "")
        if (trimmed === "") continue
        const named = trimmed.match(/^CONSTRAINT\s+([a-z_][a-z0-9_]*)\s+(.+)$/)
        if (named) {
          addConstraint(statement.table, named[1], named[2])
          continue
        }
        const column = parseColumn(trimmed)
        if (!column) continue
        columns.set(`${statement.table}.${column.name}`, { table: statement.table, ...column })
        if (column.primary) addConstraint(statement.table, `${statement.table}_pkey`, `PRIMARY KEY (${column.name})`)
      }
    } else if (statement.kind === "column") {
      const definition = statement.sql.replace(/^ALTER TABLE \S+ ADD COLUMN IF NOT EXISTS /, "")
      const column = parseColumn(definition)!
      columns.set(`${statement.table}.${column.name}`, { table: statement.table, ...column })
    } else if (statement.kind === "index") {
      indexes.set(statement.name, { table: statement.table, name: statement.name, definition: statement.sql })
    } else if (statement.kind === "constraint") {
      addConstraint(statement.table, statement.name, statement.definition!, statement.sql)
    }
  }
  return { tables, columns, indexes, constraints }
}

export const sameDefinition = (a: string, b: string) =>
  normalizeConstraintDefinition(a) === normalizeConstraintDefinition(b)

const describeColumn = (column: Pick<StoredColumn, "type" | "notNull" | "default">) =>
  `${column.type}, ${column.notNull ? "not null" : "nullable"}, default ${column.default ?? "none"}`

/**
 * Everything the stored schema does not agree on with the declared one, one plain line each.
 *
 * `catalog` is what `readCatalog` in `migrate.ts` returns: tables as a set; columns keyed
 * `table.column` with `type`, `notNull`, `default`; indexes and constraints keyed by name with their
 * `table` and stored `definition`, a constraint also with `type` and `validated`.
 */
export const schemaDifferences = (catalog: Catalog, declared: DeclaredSchema = declaredSchema()) => {
  const differences: string[] = []

  for (const table of declared.tables) {
    if (!catalog.tables.has(table)) differences.push(`table ${table}: missing`)
  }
  for (const table of catalog.tables) {
    if (!declared.tables.has(table)) differences.push(`table ${table}: not in the schema`)
  }

  for (const [key, column] of declared.columns) {
    if (!catalog.tables.has(column.table)) continue
    const stored = catalog.columns.get(key)
    if (!stored) {
      differences.push(`column ${key}: missing`)
      continue
    }
    const actual = {
      type: normalizeType(stored.type),
      notNull: stored.notNull,
      default: normalizeDefault(stored.default),
    }
    if (actual.type !== column.type || actual.notNull !== column.notNull || actual.default !== column.default) {
      differences.push(`column ${key}: stored ${describeColumn(actual)}; the schema says ${describeColumn(column)}`)
    }
  }
  for (const key of catalog.columns.keys()) {
    const [table] = key.split(".")
    if (declared.tables.has(table) && !declared.columns.has(key)) differences.push(`column ${key}: not in the schema`)
  }

  const impliedIndexes = new Set(
    [...declared.constraints.values()].filter(c => c.type === "p" || c.type === "u").map(c => c.name),
  )
  for (const [name, index] of declared.indexes) {
    if (!catalog.tables.has(index.table)) continue
    const stored = catalog.indexes.get(name)
    if (!stored) differences.push(`index ${name}: missing`)
    else if (normalizeIndexDefinition(stored.definition) !== normalizeIndexDefinition(index.definition)) {
      differences.push(
        `index ${name}: stored ${oneLine(stored.definition)}; the schema says ${oneLine(index.definition)}`,
      )
    }
  }
  for (const [name, stored] of catalog.indexes) {
    if (declared.indexes.has(name) || impliedIndexes.has(name)) continue
    if (declared.tables.has(stored.table)) differences.push(`index ${name}: not in the schema`)
  }

  for (const [name, constraint] of declared.constraints) {
    if (!catalog.tables.has(constraint.table)) continue
    const stored = catalog.constraints.get(name)
    if (!stored) {
      differences.push(`constraint ${name}: missing`)
      continue
    }
    if (!sameDefinition(stored.definition, constraint.definition)) {
      differences.push(`constraint ${name}: stored ${stored.definition}; the schema says ${constraint.definition}`)
    } else if (!stored.validated) {
      differences.push(`constraint ${name}: not validated`)
    }
  }
  for (const [name, stored] of catalog.constraints) {
    if (declared.constraints.has(name) || !declared.tables.has(stored.table)) continue
    differences.push(`constraint ${name} on ${stored.table}: not in the schema`)
  }

  return differences
}

const oneLine = (sql: string) => sql.replace(/\s+/g, " ").trim()

const checkExpression = (definition: string) =>
  definition.replace(/^CHECK\s*\(/i, "").replace(/\)\s*(NOT VALID)?\s*$/i, "")

/** How many rows break a constraint, so a failed VALIDATE can say what it found instead of what it refused. */
export const violationsQuery = ({ table, definition }: { table: string; definition: string }) => {
  if (/^CHECK\b/i.test(definition)) {
    return `select count(*)::int as n from ${table} where not (${checkExpression(definition)})`
  }
  const foreign = definition.match(/^FOREIGN KEY\s*\((\w+)\)\s*REFERENCES\s+(\w+)\s*\((\w+)\)/i)
  if (foreign) {
    const [, column, target, targetColumn] = foreign
    return `select count(*)::int as n from ${table} c
  where c.${column} is not null and not exists (select 1 from ${target} t where t.${targetColumn} = c.${column})`
  }
  return null
}
