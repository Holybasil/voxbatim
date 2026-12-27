/**
 * Turning a database failure into something safe to print.
 *
 * Pure: no network, no filesystem, no environment. Extracted from `scripts/db-migrate.ts` when a
 * second script started talking to Neon — **this is a security discipline, and two independent
 * copies of one would have drifted.** The connection string carries the password and driver-level
 * failures quote the host they could not reach, so neither may reach a transcript or a log.
 *
 * Postgres's own errors are the exception and are passed through: they arrive with a five-character
 * SQLSTATE, describe the SQL rather than the transport, and are the only messages that help.
 */
import { isPausedError } from "../../shared/db-paused.ts"

/**
 * A connection string anywhere in a message, gone before anything reads it.
 *
 * **This fixes a misdiagnosis, and the leak guarantee is the smaller half.** Every Neon URL ends in
 * `sslmode=require`, and the HTTP driver quotes the whole URL in `sourceError.message` — so before
 * this, *any* failure that carried the connection string classified as "TLS negotiation failed",
 * including a plain unreachable host. The classifier was reading the connection string instead of
 * the failure. Nothing leaked, because every branch returns a fixed phrase, but a wrong diagnosis
 * sends someone down the wrong path, which is the thing a diagnosis exists to prevent.
 */
const redactConnectionString = text => String(text).replace(/postgres(?:ql)?:\/\/\S*/gi, "«connection string»")

/** Known failure shapes, so a diagnosis never has to quote the original text. */
export const classify = raw => {
  const text = redactConnectionString(raw)
  if (/password authentication failed|28P01/i.test(text)) return "authentication failed — wrong password or role"
  if (/could not translate host name|ENOTFOUND|Name or service not known/i.test(text)) return "host not found"
  if (/ECONNREFUSED/i.test(text)) return "connection refused"
  if (/timeout|ETIMEDOUT|timed out/i.test(text)) return "timed out — network, or the compute is still waking"
  if (/certificate|self.signed|SSL|sslmode/i.test(text)) return "TLS negotiation failed"
  if (/database .* does not exist|3D000/i.test(text)) return "that database name does not exist"
  if (/fetch failed/i.test(text)) return "the HTTP driver could not reach the endpoint"
  return "unclassified failure"
}

/**
 * A Postgres error carries a five-character SQLSTATE and describes the statement; that message is
 * safe and is the useful one. Everything else came from the transport and may name the host.
 */
export const describe = error => {
  if (isPausedError(error))
    return "Neon's free quota is used up, so the database is stopped until it resets on the 1st (00:00 UTC)"
  const code = error?.code
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return `Postgres ${code}: ${error.message}`
  return classify(`${error?.message ?? ""} ${error?.sourceError?.message ?? ""}`)
}

/**
 * Why this `DATABASE_URL` cannot be used, or null if it can.
 *
 * `[SENSITIVE]` is what `vercel env pull` writes for a variable marked Sensitive, because Vercel
 * cannot read one back. It silently replaces a working value and the failure that follows looks like
 * a network problem rather than a clobbered file, which is why it is named rather than classified.
 *
 * **Returns a message rather than exiting**, so the module stays pure and each script keeps its own
 * usage line.
 */
export const checkDatabaseUrl = (url, invocation) => {
  if (!url) return `DATABASE_URL is not set — run this as: node --env-file=.env.local ${invocation}`
  if (url === "[SENSITIVE]")
    return "DATABASE_URL is still Vercel's [SENSITIVE] placeholder — paste the real one from Neon"
  return null
}
