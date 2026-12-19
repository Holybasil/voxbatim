const OWNED_TABLES = `select c.relname as table
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
  where n.nspname = 'public' and c.relkind = 'r'
  order by c.relname`

const counts = tables => [
  "select 'accounts' as table, count(*)::int as n from accounts where id = $1",
  "select 'account_identities' as table, count(*)::int as n from account_identities where account_id = $1",
  ...tables.map(table => `select '${table}' as table, count(*)::int as n from ${table} where user_id = $1`),
]

export const countQuery = tables => counts(tables).join("\nunion all\n")

const totalQuery = tables => `(select sum(n) from (${countQuery(tables)}) owned)`

export const deleteAccountQuery = tables =>
  `delete from accounts where id = $1 and ${totalQuery(tables)} = $2 returning id`

const safeName = table => {
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error(`unexpected table name: ${table}`)
  return table
}

const ownedTables = async sql => (await sql.query(OWNED_TABLES)).map(row => safeName(row.table))

export const listAccountRows = async (sql, accountId) =>
  (await sql.query(countQuery(await ownedTables(sql)), [accountId])).map(row => ({
    table: row.table,
    n: Number(row.n),
  }))

/**
 * Deletes the account only when the rows it owns still add up to `confirm`, the total the listing
 * showed. Every table's `user_id` cascades from `accounts`, so one statement takes them all.
 */
export const deleteAccount = async (sql, accountId, confirm) =>
  (await sql.query(deleteAccountQuery(await ownedTables(sql)), [accountId, confirm])).length > 0
