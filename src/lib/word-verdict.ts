import { DARK_BELOW, bare } from "../../shared/shadow.ts"
import type { Assessment, Recognized } from "./azure-pronunciation"
import { hintFor, plainHint } from "./shadow-hint"
import type { WordScored } from "./shadow-payload"

const SURE_ABOVE = 0.7

const HOMOPHONES = [
  ["to", "two", "too"],
  ["for", "four", "fore"],
  ["there", "their", "they're"],
  ["i", "eye", "aye"],
  ["no", "know"],
  ["new", "knew"],
  ["one", "won"],
  ["by", "buy", "bye"],
  ["right", "write"],
  ["here", "hear"],
  ["where", "wear"],
  ["your", "you're"],
  ["its", "it's"],
  ["our", "hour"],
  ["see", "sea"],
  ["be", "bee"],
  ["would", "wood"],
  ["whole", "hole"],
  ["week", "weak"],
  ["which", "witch"],
  ["weather", "whether"],
  ["through", "threw"],
  ["so", "sew"],
  ["some", "sum"],
  ["son", "sun"],
  ["meet", "meat"],
  ["peace", "piece"],
  ["break", "brake"],
  ["wait", "weight"],
  ["way", "weigh"],
  ["allowed", "aloud"],
]

const sameWord = (a: string, b: string) => a === b || HOMOPHONES.some(group => group.includes(a) && group.includes(b))

export const judgeWord = ({
  token,
  learner,
  heard,
}: {
  token: string
  learner: Assessment | null
  heard: readonly Recognized[]
}): WordScored => {
  const word = learner?.words.find(entry => entry.error !== "Insertion")
  if (!word || word.error === "Omission" || word.phonemes.length === 0) return { verdict: "unheard" }
  const target = bare(token)
  const best = heard[0]
  if (best && best.confidence >= SURE_ABOVE && !heard.some(entry => sameWord(bare(entry.text), target)))
    return { verdict: "other", hint: plainHint(token, word, `Sounded like “${best.text}”.`) }
  if (word.phonemes.every(phoneme => phoneme.accuracy >= DARK_BELOW))
    return { verdict: "right", hint: plainHint(token, word) }
  const ideal = word.phonemes.map(({ phoneme }) => ({ phoneme, accuracy: 100 }))
  return { verdict: "wrong", hint: hintFor(token, word, ideal) }
}
