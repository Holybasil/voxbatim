/**
 * The initial prompt whisper is given, in one place.
 *
 * Pure. It was written out twice — once in `ingest.mjs`, once in `words.mjs` — and the two had to
 * agree because `align-words.mjs` aligns one run's words onto the other run's sentences, and the
 * prompt is a *decoding input*: change it and whisper produces different text. Measured 2026-08-07,
 * the shipped `on-point-on-brand` transcript differs from a re-run with a reconstructed prompt by
 * **3.51% of words — more than turning flash attention off changes (3.02%)**. Two copies of a
 * string that sensitive is a copy too many.
 *
 * The hint is what identifies the show; the rest is the instruction that keeps punctuation from
 * collapsing.
 */
export const whisperPrompt = hint =>
  `${hint}. This is a spontaneous conversation, transcribed in complete sentences with normal capitalisation and punctuation.`
