/**
 * Cloudflare R2 — where episode audio lives.
 *
 * Audio moved out of the repository because every episode added 25–30MB that git can never reclaim.
 * What moved is the **storage location, not whether it is self-hosted**: the object here is the exact
 * file whisper transcribed, and the invariant is still `the bytes transcribed == the bytes served`.
 * Nothing may ever go back to hotlinking a publisher CDN — under DAI those bytes differ per delivery
 * and the captions no longer line up.
 *
 * The runtime never touches this module. `audioURL` is a complete absolute URL written into
 * index.json at ingest time, so `page.tsx` just hands it to `<audio src>`: no SDK in the browser, no
 * request-time call to R2, and **no R2 variable has to exist in Vercel**. Everything here is for the
 * content scripts only.
 *
 * Two things about the S3 API surface, both learned the annoying way:
 * - R2's ETag for a single PUT is the MD5 of the body, in quotes. For a multipart upload it is
 *   `<md5 of the parts' MD5s>-<parts>`, so `etagMatches` recomputes it with `PART_BYTES`, and answers
 *   null rather than a verdict when the part count says the object was cut some other way.
 * - Key path separators must survive encoding. `encodeURIComponent` on a whole key would turn `/`
 *   into `%2F` and address a different (flat) object, so segments are encoded individually.
 */
import { AwsClient } from "aws4fetch"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

/** Every variable this module needs. All five, or nothing works — there is no partial mode. */
export const R2_VARS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE"]

/**
 * The object key for one version of an episode's audio: `podcast-folder/<slug>/index.<md5 prefix>.mp3`.
 *
 * Named after the bytes so that new audio never replaces old audio at the same URL. A replaced object
 * kept being served from the CDN and the browser for up to four hours, and pages opened
 * before a deploy keep playing whatever their `audioURL` names; a new key per version keeps every page
 * on the audio its captions describe. Nothing may build a key from the slug alone: read it from
 * `audioURL`.
 */
export function audioKey(slug, md5) {
  if (!slug) throw new Error("audioKey: no slug")
  if (!/^[0-9a-f]{32}$/.test(md5 ?? "")) throw new Error(`audioKey: ${slug} needs the audio's md5, got ${md5}`)
  return `podcast-folder/${slug}/index.${md5.slice(0, 8)}.mp3`
}

/** The key for the audio in a local file. */
export const audioKeyFor = (slug, localPath) => audioKey(slug, md5Hex(readFileSync(localPath)))

/** The object key an `audioURL` names, or null when it is not a URL into this bucket. */
export function keyFromUrl(url, base) {
  if (!url || !base) return null
  const prefix = `${base.replace(/\/+$/, "")}/`
  if (!url.startsWith(prefix)) return null
  return url.slice(prefix.length).split("/").map(decodeURIComponent).join("/")
}

/** The key the episode's `index.json` plays from, or null before its first upload. */
export function currentKey(dir) {
  const metaPath = join(dir, "index.json")
  if (!existsSync(metaPath)) return null
  return keyFromUrl(JSON.parse(readFileSync(metaPath, "utf-8")).audioURL, r2Config().publicBase)
}

/** Point the episode's `index.json` at an uploaded object; true when it changed. Call only after the upload verified. */
export function setAudioURL(dir, url) {
  const metaPath = join(dir, "index.json")
  const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
  if (meta.audioURL === url) return false
  writeFileSync(metaPath, `${JSON.stringify({ ...meta, audioURL: url }, null, 2)}\n`)
  return true
}

/** Percent-encode each path segment but keep the separators. */
function encodeKey(key) {
  return key.split("/").map(encodeURIComponent).join("/")
}

/**
 * The URL a browser plays from. `base` is passed in rather than read from the environment so this
 * stays a pure function — it is the one piece of this module worth testing without credentials.
 *
 * A trailing slash on the base is tolerated because it is the obvious way to get it wrong when
 * copying a value out of the Cloudflare dashboard, and the failure it causes (`//podcast-folder/…`)
 * is a 404 that reads like a missing file rather than a malformed setting.
 */
export function publicUrl(key, base) {
  if (!base) throw new Error("publicUrl: no R2_PUBLIC_BASE")
  return `${base.replace(/\/+$/, "")}/${encodeKey(key)}`
}

/** The S3-compatible endpoint for one object. Pure, so the URL shape is testable. */
export function s3Url(accountId, bucket, key) {
  return `https://${accountId}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/${encodeKey(key)}`
}

/**
 * Total object length out of a `content-range: bytes 0-1023/70274656` header, or null.
 *
 * A ranged response's `content-length` is the slice, not the object, so the size after the slash is
 * the only thing in that response that can be compared against what was uploaded.
 */
export function parseContentRangeTotal(header) {
  const match = /\/(\d+)\s*$/.exec(header ?? "")
  return match ? Number(match[1]) : null
}

/**
 * Does what the public URL served match what was just uploaded?
 *
 * Pure, so the half worth testing needs no network and no credentials — the async caller below only
 * performs the fetch. Reports `checked: false` rather than a verdict when the response carried
 * neither a usable ETag nor a `content-range`: "could not tell" and "matches" are different answers,
 * and only one of them should read as reassuring.
 */
interface CopyVerdict {
  stale: boolean
  checked: boolean
  detail?: string
}

export function publicCopyVerdict(
  served: { etag?: string | null; total?: number | null },
  expected: { etag: string; bytes: number },
): CopyVerdict {
  const etag = normalizeEtag(served.etag)
  if (etag && etag !== expected.etag) return { stale: true, checked: true, detail: `etag ${etag}` }
  if (served.total != null && served.total !== expected.bytes)
    return { stale: true, checked: true, detail: `${served.total} bytes` }
  if (!etag && served.total == null) return { stale: false, checked: false }
  return { stale: false, checked: true }
}

export const PART_BYTES = 8 * 1024 * 1024

const md5Hex = (bytes: Buffer) => createHash("md5").update(bytes).digest("hex")

export function normalizeEtag(etag: string | null | undefined) {
  if (!etag) return null
  const bare = etag.replace(/^"|"$/g, "").toLowerCase()
  return /^[0-9a-f]{32}(-\d+)?$/.test(bare) ? bare : null
}

function multipartEtag(body: Buffer) {
  const digests: Buffer[] = []
  for (let at = 0; at < body.length; at += PART_BYTES)
    digests.push(
      createHash("md5")
        .update(body.subarray(at, at + PART_BYTES))
        .digest(),
    )
  return `${md5Hex(Buffer.concat(digests))}-${digests.length}`
}

export const expectedEtag = (body: Buffer) => (body.length <= PART_BYTES ? md5Hex(body) : multipartEtag(body))

export function etagMatches(etag: string | null | undefined, body: Buffer) {
  const bare = normalizeEtag(etag)
  if (!bare) return null
  const [, parts] = bare.split("-")
  if (parts === undefined) return bare === md5Hex(body)
  if (Number(parts) !== Math.ceil(body.length / PART_BYTES)) return null
  return bare === multipartEtag(body)
}

/**
 * Read configuration, loading `.env.local` first if the variables are not already set.
 *
 * The documented entry point runs `node scripts/push-audio.ts <slug>` with no `--env-file`, and that
 * has to keep working; requiring a flag would mean the one content entry point fails differently
 * depending on how it was invoked. An already-set variable always wins, so CI or a shell export still overrides
 * the file.
 */
export function r2Config() {
  if (R2_VARS.some(v => !process.env[v]) && existsSync(".env.local")) {
    try {
      process.loadEnvFile(".env.local")
    } catch {
      /* Unreadable or malformed: fall through to the missing-variable error, which names the fix. */
    }
  }
  const missing = R2_VARS.filter(v => !process.env[v])
  if (missing.length) {
    throw new Error(
      `R2 is not configured — missing ${missing.join(", ")}.\n` +
        "  These live in .env.local only; the site does not need them at runtime.\n" +
        "  README.md says how to set up the bucket and the token.",
    )
  }
  return {
    accountId: process.env.R2_ACCOUNT_ID,
    bucket: process.env.R2_BUCKET,
    publicBase: process.env.R2_PUBLIC_BASE,
    client: new AwsClient({
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      service: "s3",
      region: "auto",
    }),
  }
}

/** True when all five variables can be resolved. For preflight checks that want to report, not throw. */
export function isConfigured() {
  try {
    r2Config()
    return true
  } catch {
    return false
  }
}

/** `{ size, etag }` for an object, or null when it does not exist. Compare `etag` with `etagMatches`. */
export async function headObject(key) {
  const { accountId, bucket, client } = r2Config()
  const res = await client.fetch(s3Url(accountId, bucket, key), { method: "HEAD" })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`R2 HEAD ${key} failed: HTTP ${res.status}`)
  return {
    size: Number(res.headers.get("content-length") ?? 0),
    etag: res.headers.get("etag"),
  }
}

/** Delete an object. R2 answers 204 whether or not it existed; check with `headObject` afterwards. */
export async function deleteObject(key) {
  const { accountId, bucket, client } = r2Config()
  const res = await client.fetch(s3Url(accountId, bucket, key), { method: "DELETE" })
  if (!res.ok) throw new Error(`R2 DELETE ${key} failed: HTTP ${res.status}`)
}

/**
 * Upload a local file and **verify it landed intact before returning**.
 *
 * The check is not ceremony. This project's one invariant about audio is that the served bytes are
 * the transcribed bytes, and "the PUT returned 200" does not establish that — a truncated body, a
 * proxy rewriting the stream, or the wrong path variable all produce a successful-looking response.
 * Comparing R2's ETag against the one computed locally costs a hash of a file already in memory.
 */
export async function uploadAudio(localPath: string, key: string) {
  if (!existsSync(localPath)) throw new Error(`uploadAudio: missing ${localPath}`)
  const { accountId, bucket, client, publicBase } = r2Config()

  const body = readFileSync(localPath)
  const etag = expectedEtag(body)
  const url = s3Url(accountId, bucket, key)

  if (body.length <= PART_BYTES) {
    const res = await client.fetch(url, {
      method: "PUT",
      body,
      headers: { "content-type": "audio/mpeg", "content-length": String(body.length) },
    })
    if (!res.ok) throw new Error(`R2 PUT ${key} failed: HTTP ${res.status} ${await res.text().catch(() => "")}`)
  } else {
    await multipartUpload(client, url, key, body)
  }

  const stored = await headObject(key)
  if (!stored || stored.size !== body.length || normalizeEtag(stored.etag) !== etag) {
    throw new Error(
      `R2 PUT ${key} stored different bytes (etag ${stored?.etag ?? "none"}, ${stored?.size ?? 0} bytes; ` +
        `local ${etag}, ${body.length} bytes)`,
    )
  }

  const cdn = await checkPublicCopy(key, { etag, bytes: body.length })
  if (cdn.stale) {
    console.warn(
      `⚠  The CDN is still serving a previous upload of ${key} (${cdn.detail}).\n` +
        "   R2 itself is correct; the edge cached the object this one replaced, and every caption\n" +
        "   after an edit will be wrong for whoever it answers until its TTL expires (up to 4h).\n" +
        `   Purge it in the zone's Caching → Purge by URL — not anything under R2:\n` +
        `     ${cdn.url}`,
    )
  }

  return { key, url: publicUrl(key, publicBase), bytes: body.length, etag, cdn }
}

const PART_ATTEMPTS = 3

async function multipartUpload(client, url, key, body) {
  const created = await client.fetch(`${url}?uploads`, { method: "POST", headers: { "content-type": "audio/mpeg" } })
  const createdText = await created.text()
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(createdText)?.[1]
  if (!created.ok || !uploadId)
    throw new Error(`R2 multipart start ${key} failed: HTTP ${created.status} ${createdText}`)
  const upload = `${url}?uploadId=${encodeURIComponent(uploadId)}`

  try {
    const parts: string[] = []
    for (let n = 1, at = 0; at < body.length; n++, at += PART_BYTES) {
      const tag = await uploadPart(client, upload, n, Buffer.from(body.subarray(at, at + PART_BYTES)))
      parts.push(`<Part><PartNumber>${n}</PartNumber><ETag>"${tag}"</ETag></Part>`)
    }
    const done = await client.fetch(upload, {
      method: "POST",
      body: `<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`,
    })
    const doneText = await done.text()
    if (!done.ok || doneText.includes("<Error>"))
      throw new Error(`R2 multipart finish ${key} failed: HTTP ${done.status} ${doneText}`)
  } catch (e) {
    await client.fetch(upload, { method: "DELETE" }).catch(() => {})
    throw e
  }
}

async function uploadPart(client, upload, n, chunk) {
  const want = md5Hex(chunk)
  let last = ""
  for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt++) {
    try {
      const res = await client.fetch(`${upload}&partNumber=${n}`, {
        method: "PUT",
        body: chunk,
        headers: { "content-length": String(chunk.length) },
      })
      const text = await res.text().catch(() => "")
      const got = normalizeEtag(res.headers.get("etag"))
      if (res.ok && got === want) return want
      last = `HTTP ${res.status}, etag ${got ?? "none"} instead of ${want} ${text}`.trim()
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } }
      last = `${err.message}${err.cause?.code ? ` (${err.cause.code})` : ""}`
    }
    console.warn(`   part ${n} attempt ${attempt}/${PART_ATTEMPTS} failed: ${last}`)
  }
  throw new Error(`R2 multipart part ${n} failed ${PART_ATTEMPTS} times: ${last}`)
}

/**
 * Read the first kilobyte back through the **public** URL and say whether the CDN is still serving
 * the object this upload replaced.
 *
 * **A ranged GET, never a HEAD, and that is the whole point.** Measured 2026-09-07 after
 * `retrim.ts` replaced an object 37 minutes after `align.ts` had: HEAD answered
 * `cf-cache-status: DYNAMIC` with the correct ETag and byte count, while ranged GETs were a `HIT` on
 * the previous object for the rest of a 4h TTL — `ffprobe` on the public URL returned 3636.82s
 * against a local 3513.70s. A ranged GET is what `<audio>` issues, so the request type that looked
 * healthy was the one nothing plays from. Two diagnoses were wrong before that one.
 *
 * **Never throws and never fails the upload.** By the time this runs the origin already holds the
 * right bytes and `index.mp3` has already been rewritten, so a stale edge is something to purge, not
 * a reason to abandon the run — the same reason `resplit.ts --check-units` is not fatal. A network
 * failure here reports "not checked", which is deliberately not the same as "matches".
 */
export async function checkPublicCopy(
  key: string,
  expected: { etag: string; bytes: number },
): Promise<CopyVerdict & { url: string }> {
  const { publicBase } = r2Config()
  const url = publicUrl(key, publicBase)
  try {
    const res = await fetch(url, { headers: { range: "bytes=0-1023" } })
    if (!res.ok) return { stale: false, checked: false, url }
    await res.arrayBuffer()
    const served = {
      etag: res.headers.get("etag"),
      total: parseContentRangeTotal(res.headers.get("content-range")),
    }
    return { ...publicCopyVerdict(served, expected), url }
  } catch {
    return { stale: false, checked: false, url }
  }
}

/** Download an object's bytes. Throws when it is missing — a caller wanting "maybe" should HEAD first. */
export async function downloadObject(key) {
  const { accountId, bucket, client } = r2Config()
  const res = await client.fetch(s3Url(accountId, bucket, key))
  if (!res.ok) throw new Error(`R2 GET ${key} failed: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Refuse to overwrite a local mp3 unless R2 holds the same bytes.
 *
 * This replaces `assertCommitted`, whose premise was "git holds the only other copy, so refuse to
 * run on a dirty tree". Audio is no longer in git, so that guard would now pass while protecting
 * nothing — the failure mode of a stale guard is worse than not having one, because it reads as
 * safety. The property being checked is unchanged: **a recoverable copy exists elsewhere**, so a bad
 * run can be undone with `git checkout` of the episode's files and `node scripts/pull-audio.ts <slug> --force`.
 *
 * Size alone would catch truncation and the wrong file; the ETag also catches same-length corruption,
 * and is used whenever `etagMatches` can recompute it.
 */
export async function assertBackedUp(slug, localPath, key = currentKey(dirname(localPath))) {
  const remote = key ? await headObject(key) : null
  if (!remote) {
    throw new Error(
      `${key ?? `${slug}'s audioURL`} is not in R2, and index.mp3 is about to be overwritten with no way back.\n` +
        `  Upload the current file first, then re-run.`,
    )
  }

  const localSize = statSync(localPath).size
  if (remote.size !== localSize) {
    throw new Error(
      `${key} in R2 is ${remote.size} bytes but ${localPath} is ${localSize}.\n` +
        "  They are not the same file, so the R2 copy is not a way back from this run.\n" +
        `  Resolve it deliberately: node scripts/pull-audio.ts ${slug} --force  (take R2's), or upload the local one.`,
    )
  }

  const local = readFileSync(localPath)
  const match = etagMatches(remote.etag, local)
  if (match === false) {
    throw new Error(
      `${key} in R2 has the same size as ${localPath} but different contents ` +
        `(remote ${remote.etag}, local ${expectedEtag(local)}).\n` +
        "  One of them is corrupt. Do not overwrite anything until you know which.",
    )
  }

  return { key, size: localSize, verifiedBy: match ? "etag" : "size" }
}

export const LOCAL_BACKUP = "index.untrimmed.mp3"

export const backupPlan = ({ inR2, committed }) => (inR2 ? "r2" : committed ? "refuse" : "local")

export function isCommitted(slug) {
  try {
    execFileSync("git", ["cat-file", "-e", `HEAD:public/podcast-folder/${slug}/index.csv`], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/**
 * Make sure a copy of `localPath` exists before it is overwritten. `keepLocal` also keeps
 * index.untrimmed.mp3 for an episode R2 already holds: `retrim.ts --sponsors` needs it, because the
 * old R2 object is deleted once every page has moved to the new one.
 */
export async function ensureBackup(slug: string, localPath: string, { keepLocal = false } = {}) {
  const key = currentKey(dirname(localPath))
  const plan = backupPlan({ inR2: Boolean(key && (await headObject(key))), committed: isCommitted(slug) })
  if (plan === "refuse")
    throw new Error(
      `${key ?? `${slug}'s audioURL`} is not in R2, yet ${slug} is already committed, so index.mp3 has no copy anywhere else.\n` +
        `  Upload it first: node scripts/push-audio.ts ${slug}`,
    )
  const verified = plan === "r2" ? await assertBackedUp(slug, localPath, key) : null
  if (plan === "r2" && !keepLocal) return { plan, ...verified }

  const backupPath = join(dirname(localPath), LOCAL_BACKUP)
  if (!existsSync(backupPath)) {
    const partial = join(dirname(localPath), `.index.untrimmed.${process.pid}.mp3`)
    copyFileSync(localPath, partial)
    renameSync(partial, backupPath)
  }
  return { plan, ...verified, path: backupPath }
}
