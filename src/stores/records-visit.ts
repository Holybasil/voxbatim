import { create } from "zustand"

import type { RecordsTarget } from "@/lib/records"
import { sameTarget } from "@/lib/records-grid"

interface RecordsVisit {
  shown: RecordsTarget | null
  reading: boolean
  confirmed: boolean
}

export const useRecordsVisit = create<RecordsVisit>(() => ({ shown: null, reading: false, confirmed: false }))

export const showRecord = (shown: RecordsTarget | null, unseen: boolean, calendarKnown: boolean) => {
  const state = useRecordsVisit.getState()
  const confirmed = state.confirmed || (unseen && calendarKnown)
  const reading = confirmed || unseen
  const same = sameTarget(shown, state.shown) || (shown === null && state.shown === null)
  if (same && reading === state.reading && confirmed === state.confirmed) return
  useRecordsVisit.setState({ shown, reading, confirmed })
}

export const leaveRecords = () => useRecordsVisit.setState({ shown: null, reading: false, confirmed: false })
