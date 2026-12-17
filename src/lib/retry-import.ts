const RELOAD_AFTER_FAILURES = 2

export const pageOf = (pathname: string) =>
  pathname === "/records" || pathname.startsWith("/records/") ? "/records" : pathname

export const safeToReload = ({
  page,
  unsavedNote,
  mentorOpen,
}: {
  page: string
  unsavedNote: boolean
  mentorOpen: boolean
}) => !page.startsWith("/podcasts/") && !unsavedNote && !mentorOpen

export interface RetryDeps {
  checkNetwork: () => Promise<boolean>
  wait: () => Promise<void>
  wantReload: () => void
}

export const loadWithRetry = async <T>(load: () => Promise<T>, deps: RetryDeps): Promise<T> => {
  let failures = 0
  for (;;) {
    try {
      return await load()
    } catch {
      if (await deps.checkNetwork()) {
        failures += 1
        if (failures === RELOAD_AFTER_FAILURES) deps.wantReload()
      }
      await deps.wait()
    }
  }
}
