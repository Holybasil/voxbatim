import "server-only"

import { newAccountId } from "./account-id"
import type { Sql } from "./db"

export const resolveAccount = async (sql: Sql, provider: string, providerUserId: string): Promise<string> => {
  const candidate = newAccountId(provider, providerUserId, () => crypto.randomUUID())
  const results = await sql.transaction([
    sql.query(
      `insert into accounts (id) select $3
       where not exists (select 1 from account_identities where provider = $1 and provider_user_id = $2)
       on conflict (id) do nothing`,
      [provider, providerUserId, candidate],
    ),
    sql.query(
      `insert into account_identities (provider, provider_user_id, account_id) values ($1, $2, $3)
       on conflict (provider, provider_user_id) do nothing`,
      [provider, providerUserId, candidate],
    ),
    sql.query("select account_id from account_identities where provider = $1 and provider_user_id = $2", [
      provider,
      providerUserId,
    ]),
  ])
  const row = results[2][0]
  if (!row) throw new Error("account identity was not stored")
  return String(row.account_id)
}
