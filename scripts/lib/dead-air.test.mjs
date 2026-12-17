import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DEFAULTS, planEdgeTrim, protectSpeech } from "./dead-air.mjs"

const DURATION = 100

describe("planEdgeTrim", () => {
  it("trims both edges, keeping the lead-in and lead-out margins", () => {
    const { headCut, tailCut } = planEdgeTrim(DURATION, [
      [0, 4],
      [40, 41],
      [95, DURATION],
    ])

    assert.equal(headCut, 4 - DEFAULTS.leadIn)
    assert.equal(tailCut, 95 + DEFAULTS.leadOut)
  })

  it("ignores silence in the body of the file", () => {
    // A pause mid-episode is the speaker breathing, not an artefact of a rounded cut point.
    const { headCut, tailCut } = planEdgeTrim(DURATION, [[40, 45]])

    assert.equal(headCut, 0)
    assert.equal(tailCut, DURATION)
  })

  it("ignores edge silence shorter than the threshold", () => {
    const { headCut, tailCut } = planEdgeTrim(DURATION, [
      [0, DEFAULTS.minEdgeSilence - 0.01],
      [DURATION - 0.5, DURATION],
    ])

    assert.equal(headCut, 0)
    assert.equal(tailCut, DURATION)
  })

  it("is idempotent: its own output does not trigger another trim", () => {
    /*
     * The whole point of leadIn/leadOut sitting under minEdgeSilence. Run once, then feed back the
     * silence the first run left behind — nothing more may be removed.
     */
    const first = planEdgeTrim(DURATION, [
      [0, 4],
      [95, DURATION],
    ])
    const trimmed = first.tailCut - first.headCut
    const second = planEdgeTrim(trimmed, [
      [0, DEFAULTS.leadIn],
      [trimmed - DEFAULTS.leadOut, trimmed],
    ])

    assert.equal(second.headCut, 0)
    assert.equal(second.tailCut, trimmed)
  })

  it("counts silence that starts slightly after 0 as head silence", () => {
    // Measured: on-point-on-brand opens with 0.24s of the ad's decaying tail before the room tone.
    const { headCut } = planEdgeTrim(DURATION, [[0.235, 3.903]])

    assert.ok(Math.abs(headCut - (3.903 - DEFAULTS.leadIn)) < 1e-9)
  })

  it("rejects margins that would break idempotency", () => {
    assert.throws(() => planEdgeTrim(DURATION, [[0, 4]], { leadOut: 1.0, minEdgeSilence: 0.8 }), /idempotent|shaving/i)
  })

  it("refuses to trim a file down to nothing", () => {
    assert.throws(() => planEdgeTrim(10, [[0, 9.9]]), /refusing/i)
  })

  it("does nothing when there is no silence at all", () => {
    const { headCut, tailCut } = planEdgeTrim(DURATION, [])

    assert.equal(headCut, 0)
    assert.equal(tailCut, DURATION)
  })
})

describe("protectSpeech", () => {
  it("leaves a plan alone when no speech reaches into the cut", () => {
    const plan = protectSpeech({ headCut: 3, tailCut: 95 }, [[5, 90]], DURATION)

    assert.deepEqual(plan, { headCut: 3, tailCut: 95, limited: { head: false, tail: false } })
  })

  it("moves the tail cut past a quiet last word that silencedetect counted as silence", () => {
    const plan = protectSpeech(
      { headCut: 0, tailCut: 88.6 },
      [
        [10, 88],
        [88.7, 89.3],
      ],
      DURATION,
    )

    assert.equal(plan.tailCut, 89.3 + DEFAULTS.leadOut)
    assert.equal(plan.limited.tail, true)
  })

  it("moves the head cut back before the first word", () => {
    const plan = protectSpeech(
      { headCut: 4, tailCut: DURATION },
      [
        [2.5, 3],
        [6, 50],
      ],
      DURATION,
    )

    assert.equal(plan.headCut, 2.5 - DEFAULTS.leadIn)
    assert.equal(plan.limited.head, true)
  })

  it("never moves a cut outside the file", () => {
    const plan = protectSpeech(
      { headCut: 1, tailCut: 99 },
      [
        [0.1, 0.4],
        [99.8, 101],
      ],
      DURATION,
    )

    assert.equal(plan.headCut, 0)
    assert.equal(plan.tailCut, DURATION)
  })

  it("does not report a limit at an edge that was not being trimmed", () => {
    const plan = protectSpeech({ headCut: 0, tailCut: DURATION }, [[0.1, 99.9]], DURATION)

    assert.deepEqual(plan, { headCut: 0, tailCut: DURATION, limited: { head: false, tail: false } })
  })

  it("drops an edge trim that the guard shrank below the edge-silence threshold", () => {
    const plan = protectSpeech({ headCut: 0, tailCut: 95 }, [[10, 99.2]], DURATION)

    assert.equal(plan.tailCut, DURATION)
    assert.equal(plan.limited.tail, true)
  })

  it("ignores empty spans", () => {
    const plan = protectSpeech(
      { headCut: 3, tailCut: 95 },
      [
        [1, 1],
        [96, 96],
      ],
      DURATION,
    )

    assert.deepEqual(plan, { headCut: 3, tailCut: 95, limited: { head: false, tail: false } })
  })
})
