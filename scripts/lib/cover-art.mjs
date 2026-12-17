/**
 * Resolving Apple cover art to a locally-served file.
 *
 * - The last path segment of an mzstatic URL is a **transform spec, not a filename**:
 *   `.../mza_123.jpg/600x600bb.jpg` asks the CDN for a 600x600 render.
 * - The spec is matched with an anchored regex rather than a literal replace. The previous
 *   `.replace("/600x600bf", "/1200x1200bf")` silently no-opped on `600x600bb` — a different fit
 *   code — which is why some episodes stored 1200x1200 and others 600x600. A replace that fails
 *   open leaves no trace, so `coverArtURL` throws instead.
 * - Cover art is downloaded and served from `public/` for the same reason as audio: the bytes we
 *   serve should be bytes we control, not a runtime dependency on a publisher CDN.
 *
 * Sizing is set by what `next/image` requests, not by the CSS size. Covers render at 150px and
 * 120px, but the 2x srcset entry asks for **w=384**, and Next does not upscale — a source below
 * 384 is served at source size and looks soft. Measured, source -> delivered at w=384:
 *
 *     300x300bb-60   21,141 ->  12,006   (300x300 — too small, this was the bug)
 *     384x384bb      41,892 ->  17,539
 *     600x600bb      74,870 ->  17,846
 *     800x800bb     108,125 ->  17,906
 *     1200x1200bb   183,898 ->  17,822
 *
 * Delivered bytes plateau from 600 up, so a bigger source is not a sharper image — 600 is the
 * point where downsampling stops gaining and headroom is still cheap. No `-60` quality suffix:
 * the optimizer does the compressing, so handing it a pre-degraded source only compounds
 * generation loss.
 */

/**
 * Stored source width. Deliberately larger than the 384 the optimizer asks for, so downsampling
 * (not upscaling) does the work. See the measurements above before changing this.
 */
export const COVER_SOURCE_SIZE = 600

/** `bb` is the fit code Apple's own artworkUrl600 uses; a trailing `-NN` is its quality knob. */
const SPEC = /\/\d+x\d+[a-z]{2}(?:-\d+)?\.(?:jpe?g|png)$/i

/**
 * Rewrite an mzstatic artwork URL to request `size`x`size`.
 * Throws when the URL carries no recognisable transform spec — callers must not silently
 * fall back to an unknown size.
 */
export function coverArtURL(artworkURL, size = COVER_SOURCE_SIZE) {
  if (!artworkURL) throw new Error("coverArtURL: no artwork URL")
  if (!SPEC.test(artworkURL)) {
    throw new Error(`coverArtURL: no size spec in the last path segment of ${artworkURL}`)
  }
  return artworkURL.replace(SPEC, `/${size}x${size}bb.jpg`)
}

/**
 * Download the cover and return its bytes. Rejects non-image responses so a CDN error page
 * never lands on disk as `index.jpg`.
 */
export async function fetchCover(artworkURL, size = COVER_SOURCE_SIZE) {
  const url = coverArtURL(artworkURL, size)
  const res = await fetch(url, { redirect: "follow" })
  if (!res.ok) throw new Error(`cover download failed: HTTP ${res.status} for ${url}`)

  const type = res.headers.get("content-type") ?? ""
  if (!type.startsWith("image/")) throw new Error(`cover download returned ${type || "no content-type"} for ${url}`)

  const bytes = Buffer.from(await res.arrayBuffer())
  if (!bytes.length) throw new Error(`cover download was empty for ${url}`)
  return { bytes, url, contentType: type }
}
