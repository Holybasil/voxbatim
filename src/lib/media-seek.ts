const HAVE_FUTURE_DATA = 3
const MEDIA_ERR_DECODE = 3

export const DECODE_RELOAD_WINDOW_MS = 60_000

export const canSeekNow = ({ paused, hadData }: { paused: boolean; hadData: boolean }): boolean => !paused || hadData

export const transportSpins = ({
  paused,
  readyState,
  waiting,
}: {
  paused: boolean
  readyState: number
  waiting: boolean
}): boolean => !paused && (readyState < HAVE_FUTURE_DATA || waiting)

export const reloadsOnError = ({
  code,
  now,
  lastReloadAt,
}: {
  code: number | undefined
  now: number
  lastReloadAt: number | null
}): boolean => code === MEDIA_ERR_DECODE && (lastReloadAt === null || now - lastReloadAt >= DECODE_RELOAD_WINDOW_MS)
