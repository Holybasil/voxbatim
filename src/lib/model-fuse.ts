export const FUSE_CALLS_PER_DAY = 300

export const utcDay = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10)
