import { execFileSync } from "node:child_process"

export const LIST_PATH = "public/podcast-folder/index.json"

const ID_LINE = /^[+ -]\s+"id": (\d+),?$/gm

export const maxIdInHistory = log => Math.max(0, ...[...log.matchAll(ID_LINE)].map(([, id]) => Number(id)))

export const usedMaxId = () =>
  maxIdInHistory(
    execFileSync("git", ["log", "-p", "--format=", "HEAD", "--", LIST_PATH], {
      encoding: "utf-8",
      maxBuffer: 256 * 1024 * 1024,
    }),
  )

export const nextEpisodeId = (list, usedMax) => Math.max(usedMax, ...list.map(e => e.id ?? 0)) + 1
