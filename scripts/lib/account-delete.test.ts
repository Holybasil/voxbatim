import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { countQuery, deleteAccountQuery } from "./account-delete.ts"

describe("countQuery", () => {
  it("counts the account, its identities and every owned table, all by the one parameter", () => {
    const text = countQuery(["units", "model_usage"])
    assert.match(text, /from accounts where id = \$1/)
    assert.match(text, /from account_identities where account_id = \$1/)
    assert.match(text, /'units' as table, count\(\*\)::int as n from units where user_id = \$1/)
    assert.match(text, /from model_usage where user_id = \$1/)
    assert.equal(text.match(/union all/g)!.length, 3)
    assert.ok(!text.includes("$2"))
  })
})

describe("deleteAccountQuery", () => {
  it("deletes only while the rows still add up to the confirmed total", () => {
    const text = deleteAccountQuery(["units"])
    assert.match(text, /^delete from accounts where id = \$1 and \(select sum\(n\) from \(/)
    assert.match(text, /\) owned\) = \$2 returning id$/)
  })
})
