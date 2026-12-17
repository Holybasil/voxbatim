export const CACHE_FILE = "index.whisper-words.json"

// -ojf carries the tokens; -dtw replaces whisper's own coarse timestamps, which sit a median
// 540ms away; -nfa is mandatory, because flash attention disables DTW with exit code 0 and no
// error. No -ovtt: nothing here may be mistaken for index.source.vtt.
export const decodingArgs = ({ prompt, dtwPreset }) => [
  ...["-l", "en"],
  ...["--prompt", prompt],
  ...["-ojf", "-dtw", dtwPreset, "-nfa"],
  ...["-t", "8"],
]

// - -l en is mandatory: large-v3-turbo is multilingual, and without pinning the language it
//   occasionally misdetects and corrupts an entire episode
// - No -ml: we re-split on punctuation ourselves, so whisper should emit segments as long as possible
// - A prompt that is punctuated prose, and no --carry-initial-prompt: re-prepending it per segment
//   dropped real sentences and no longer kept punctuation up.
// - The prompt is built by `lib/whisper-prompt.mjs` and stored in index.json, because it is a decoding
//   input: a different prompt is a different transcript, measured at 3.51% of words.
// - -ot restarts a runaway decode; its times stay on the whole file's timeline.
export const transcriptArgs = ({ model, wav, prompt, outBase, offsetSeconds = 0 }) => [
  ...["-m", model, "-f", wav, "-l", "en", "--prompt", prompt, "-ovtt", "-of", outBase, "-t", "8"],
  ...(offsetSeconds > 0 ? ["-ot", String(Math.round(offsetSeconds * 1000))] : []),
]

export function cachedTranscription(cache, inputs) {
  if (!cache?.inputs || !cache.whisper) return { whisper: null, changed: ["no saved output"] }
  const changed = Object.keys(inputs).filter(key => JSON.stringify(cache.inputs[key]) !== JSON.stringify(inputs[key]))
  return changed.length ? { whisper: null, changed } : { whisper: cache.whisper, changed }
}
