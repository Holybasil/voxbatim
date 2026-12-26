import { describe, expect, it } from "vitest"

import { WRITE_INTERVAL_MS } from "./episode-progress"
import {
  IDLE_METER,
  drainMeter,
  formatListened,
  isListeningTotal,
  listenedMinutes,
  listenedMinutesLabel,
  listenedText,
  meteredSeconds,
  refundMeter,
  shouldSendListening,
  startMeter,
  stopMeter,
} from "./listening"

describe("listenedMinutes", () => {
  it("rounds to the nearest minute", () => {
    expect(listenedMinutes(29)).toBe(0)
    expect(listenedMinutes(30)).toBe(1)
    expect(listenedMinutes(103)).toBe(2)
    expect(listenedMinutes(344)).toBe(6)
  })
})

describe("listenedMinutesLabel", () => {
  it("shows under a minute as <1 and nothing as 0", () => {
    expect(listenedMinutesLabel(0)).toBe("0")
    expect(listenedMinutesLabel(12)).toBe("<1")
    expect(listenedMinutesLabel(29)).toBe("<1")
    expect(listenedMinutesLabel(30)).toBe("1")
    expect(listenedMinutesLabel(103)).toBe("2")
  })
})

describe("the meter", () => {
  it("counts nothing while idle", () => {
    expect(meteredSeconds(IDLE_METER, 10_000)).toBe(0)
  })

  it("counts the time between start and stop", () => {
    const meter = stopMeter(startMeter(IDLE_METER, 1_000), 4_500)
    expect(meteredSeconds(meter, 99_000)).toBe(3.5)
  })

  it("does not count a paused stretch", () => {
    let meter = startMeter(IDLE_METER, 0)
    meter = stopMeter(meter, 2_000)
    meter = startMeter(meter, 60_000)
    meter = stopMeter(meter, 63_000)
    expect(meteredSeconds(meter, 100_000)).toBe(5)
  })

  it("counts a running stretch up to now", () => {
    expect(meteredSeconds(startMeter(IDLE_METER, 1_000), 3_000)).toBe(2)
  })

  it("ignores a second start, so a repeated playing event does not restart the stretch", () => {
    const meter = startMeter(startMeter(IDLE_METER, 1_000), 5_000)
    expect(meteredSeconds(meter, 6_000)).toBe(5)
  })

  it("ignores a second stop", () => {
    const stopped = stopMeter(startMeter(IDLE_METER, 0), 1_000)
    expect(stopMeter(stopped, 9_000)).toBe(stopped)
  })

  it("never counts backwards", () => {
    expect(meteredSeconds(stopMeter(startMeter(IDLE_METER, 5_000), 4_000), 6_000)).toBe(0)
  })

  it("drains what was counted and keeps a running stretch going from now", () => {
    const drained = drainMeter(startMeter(IDLE_METER, 0), 15_000)
    expect(drained.seconds).toBe(15)
    expect(meteredSeconds(drained.meter, 15_000)).toBe(0)
    expect(meteredSeconds(drained.meter, 17_000)).toBe(2)
  })

  it("drains a stopped meter to idle", () => {
    const drained = drainMeter(stopMeter(startMeter(IDLE_METER, 0), 3_000), 10_000)
    expect(drained.seconds).toBe(3)
    expect(drained.meter).toEqual(IDLE_METER)
  })

  it("takes back seconds a failed send did not deliver", () => {
    const drained = drainMeter(startMeter(IDLE_METER, 0), 15_000)
    const refunded = refundMeter(drained.meter, drained.seconds)
    expect(meteredSeconds(refunded, 30_000)).toBe(30)
  })
})

describe("shouldSendListening", () => {
  it("waits out the progress write interval", () => {
    expect(shouldSendListening({ now: WRITE_INTERVAL_MS - 1, seconds: 14, lastSentAt: 0 })).toBe(false)
    expect(shouldSendListening({ now: WRITE_INTERVAL_MS, seconds: 15, lastSentAt: 0 })).toBe(true)
  })

  it("sends early when forced", () => {
    expect(shouldSendListening({ now: 3_000, seconds: 3, lastSentAt: 0, force: true })).toBe(true)
  })

  it("never sends less than a second, forced or not", () => {
    expect(shouldSendListening({ now: 60_000, seconds: 0.9, lastSentAt: 0 })).toBe(false)
    expect(shouldSendListening({ now: 60_000, seconds: 0.9, lastSentAt: 0, force: true })).toBe(false)
    expect(shouldSendListening({ now: 60_000, seconds: Number.NaN, lastSentAt: 0, force: true })).toBe(false)
  })
})

describe("isListeningTotal", () => {
  it("takes a slug with a finite number of seconds and nothing else", () => {
    expect(isListeningTotal({ slug: "a", seconds: 12.5 })).toBe(true)
    expect(isListeningTotal({ slug: "a", seconds: "12" })).toBe(false)
    expect(isListeningTotal({ slug: "a", seconds: Number.NaN })).toBe(false)
    expect(isListeningTotal({ seconds: 3 })).toBe(false)
    expect(isListeningTotal(null)).toBe(false)
  })
})

describe("listenedText", () => {
  it("says how long an episode in progress was listened to", () => {
    expect(listenedText({ seconds: 4080, finished: false, reached: true })).toBe("Listened · 1h 8m")
  })

  it("says how long a finished episode was listened to", () => {
    expect(listenedText({ seconds: 5517, finished: true, reached: true })).toBe("Finished · 1h 32m")
  })

  it("says 0s for an episode noted but never played", () => {
    expect(listenedText({ seconds: undefined, finished: false, reached: true })).toBe("Listened · 0s")
  })

  it("says only Finished for a finished episode with no listening on record", () => {
    expect(listenedText({ seconds: undefined, finished: true, reached: true })).toBe("Finished")
  })

  it("hides the line for an episode in progress when the totals could not be read", () => {
    expect(listenedText({ seconds: undefined, finished: false, reached: false })).toBeNull()
  })

  it("says only Finished for a finished episode when the totals could not be read", () => {
    expect(listenedText({ seconds: 300, finished: true, reached: false })).toBe("Finished")
  })
})

describe("formatListened", () => {
  it("writes hours, minutes and seconds, leaving out the parts that are zero", () => {
    expect(formatListened(241)).toBe("4m 1s")
    expect(formatListened(190.4)).toBe("3m 10s")
    expect(formatListened(45)).toBe("45s")
    expect(formatListened(240)).toBe("4m")
    expect(formatListened(3903)).toBe("1h 5m 3s")
    expect(formatListened(3600)).toBe("1h")
    expect(formatListened(3603)).toBe("1h 3s")
    expect(formatListened(0)).toBe("0s")
  })
})
