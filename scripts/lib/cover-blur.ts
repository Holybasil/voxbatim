import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"

import { BLUR_SIDE } from "../../shared/cover-blur.ts"

const run = promisify(execFile)

const coverBlur = async file => {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      `scale=${BLUR_SIDE}:${BLUR_SIDE}:flags=area`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { encoding: "buffer" },
  )
  if (stdout.length !== BLUR_SIDE * BLUR_SIDE * 3) throw new Error(`${file}: ffmpeg returned ${stdout.length} bytes`)
  return stdout.toString("hex")
}

const publicFile = url => join("public", url)

export const refreshBlurs = async list => {
  const cache = new Map()
  const blurOf = async url => {
    if (!url || !existsSync(publicFile(url))) return undefined
    if (!cache.has(url)) cache.set(url, await coverBlur(publicFile(url)))
    return cache.get(url)
  }
  let changed = 0
  for (const entry of list) {
    const image = await blurOf(entry.imageURL)
    const channel = await blurOf(entry.channelImageURL)
    if (entry.imageBlur !== image || entry.channelImageBlur !== channel) changed++
    if (image) entry.imageBlur = image
    else delete entry.imageBlur
    if (channel) entry.channelImageBlur = channel
    else delete entry.channelImageBlur
  }
  return changed
}
