import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { checkDatabaseUrl, classify, describe as describeError } from "./db-errors.ts"

const URL = "postgresql://user:hunter2@ep-cool-name-123456.us-east-2.aws.neon.tech/neondb?sslmode=require"

describe("classify", () => {
  it("names the failures worth telling apart", () => {
    assert.match(classify("password authentication failed for user"), /authentication failed/)
    assert.match(classify("error 28P01"), /authentication failed/)
    assert.match(classify("getaddrinfo ENOTFOUND ep-x.neon.tech"), /host not found/)
    assert.match(classify("connect ECONNREFUSED 1.2.3.4:5432"), /connection refused/)
    assert.match(classify("ETIMEDOUT"), /timed out/)
    assert.match(classify("self signed certificate in chain"), /TLS/)
    assert.match(classify('database "nope" does not exist'), /database name does not exist/)
    assert.match(classify("fetch failed"), /could not reach the endpoint/)
  })

  it("falls back rather than passing text through", () => {
    assert.equal(classify("something nobody anticipated"), "unclassified failure")
  })

  /*
   * Every Neon URL ends in `sslmode=require` and the driver quotes the whole URL, so without
   * redaction an unreachable host classified as a TLS failure — the classifier reading the
   * connection string instead of the failure.
   */
  it("classifies the failure, not the connection string that came with it", () => {
    assert.equal(classify(`fetch failed: connect to ${URL}`), "the HTTP driver could not reach the endpoint")
    assert.equal(classify(`ECONNREFUSED while dialing ${URL}`), "connection refused")
  })

  it("still recognises a real TLS failure once the URL is gone", () => {
    assert.equal(classify(`self signed certificate in chain (${URL})`), "TLS negotiation failed")
  })
})

describe("describe", () => {
  it("names a database Neon has stopped for the month", () => {
    const stopped = "Neon's free quota is used up, so the database is stopped until it resets on the 1st (00:00 UTC)"
    const body =
      '{"message":"Your account or project has exceeded the quota. Upgrade your plan to increase limits.","code":""}'
    assert.equal(describeError({ code: "", message: `Server error (HTTP status 402): ${body}` }), stopped)
    assert.equal(describeError({ code: "53000", message: "compute time quota exceeded" }), stopped)
  })

  it("passes a Postgres error through, because it is about the SQL", () => {
    assert.equal(
      describeError({ code: "42P01", message: 'relation "units" does not exist' }),
      'Postgres 42P01: relation "units" does not exist',
    )
  })

  /*
   * The whole reason this module exists. A driver error names the host it could not reach, and a
   * `sourceError` can carry the connection string itself.
   */
  it("never lets a transport error's text out", () => {
    const out = describeError({ message: `fetch failed`, sourceError: { message: `connect to ${URL}` } })
    assert.equal(out, "the HTTP driver could not reach the endpoint")
    assert.ok(!out.includes("hunter2"))
    assert.ok(!out.includes("neon.tech"))
  })

  it("does not treat a non-SQLSTATE code as one", () => {
    assert.equal(describeError({ code: "ECONNREFUSED", message: "connect ECONNREFUSED" }), "connection refused")
  })

  it("survives an error that is not an object", () => {
    assert.equal(describeError(undefined), "unclassified failure")
  })
})

describe("checkDatabaseUrl", () => {
  it("passes a real URL", () => {
    assert.equal(checkDatabaseUrl(URL, "scripts/check-units.ts"), null)
  })

  it("names the script in the usage line when the variable is unset", () => {
    assert.match(checkDatabaseUrl(undefined, "scripts/check-units.ts")!, /scripts\/check-units\.ts/)
  })

  it("names Vercel's placeholder rather than classifying the failure it causes", () => {
    assert.match(checkDatabaseUrl("[SENSITIVE]", "scripts/db-migrate.ts")!, /\[SENSITIVE\] placeholder/)
  })
})
