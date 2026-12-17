/**
 * Grouping episodes by the show they came from.
 *
 * A channel has no identity of its own in the data — episodes carry a `publisher`, which is the
 * show's display name. That string is not a key: publishers rename themselves, and a URL derived
 * from a display name changes when the display name does, breaking every link to it.
 *
 * So `channelSlug` is **written once, at ingest, and reused thereafter**. Deriving it fresh on every
 * ingest would be the same thing as keying on the display string, one rename later: the renamed show
 * would produce a different slug and the channel would silently split in two, with the back catalogue
 * on one URL and everything new on another.
 *
 * Pure — no filesystem, no network. `ingest.mjs` passes the list it already read.
 */
import { slugifyChannel } from "../../shared/channel.ts"

/**
 * The slug a new episode of `publisher` belongs under.
 *
 * Reuses whatever the channel is already filed as, matching on the publisher string first and then
 * on the derived slug. The second pass is what survives a cosmetic rename — "The Daily" to "The
 * Daily " or a changed apostrophe both slugify the same and stay one channel.
 *
 * A genuine rename ("Show A" → "Show B") produces a new slug and a new channel. That is the honest
 * answer: nothing in the feed says the two are the same show, and guessing would merge unrelated
 * ones. Fixing it is a hand edit of one field.
 *
 * @param {string} publisher
 * @param {{publisher?: string, channelSlug?: string}[]} list existing episode list entries
 */
export function channelSlugFor(publisher, list = []) {
  const derived = slugifyChannel(publisher)

  const byName = list.find(entry => entry.publisher === publisher && entry.channelSlug)
  if (byName) return byName.channelSlug

  const bySlug = list.find(entry => entry.channelSlug && slugifyChannel(entry.publisher) === derived && derived !== "")
  if (bySlug) return bySlug.channelSlug

  return derived
}

/*
 * Grouping lives in `src/lib/channels.ts`, not here. Only the app groups; only ingest assigns.
 */
