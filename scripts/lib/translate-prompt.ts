/**
 * Building and parsing the batch-translation exchange. Pure — no network, no filesystem.
 *
 * Three decisions this file exists to hold:
 *
 * - **Numbered output, not a positional array.** The model answers with {"1": "…", "2": "…"}. A
 *   dropped line is then detectable *and identifiable*, instead of silently shifting every later
 *   translation up by one — which is the failure mode that would quietly mistranslate the rest of
 *   an episode.
 * - **Overlap context.** A podcast is one continuous conversation, so sentences before the batch
 *   are handed to the model for reading but explicitly excluded from its output. Without this the
 *   seam between batches reads as a topic change.
 * - **The system prompt is the product.** Everything else here is plumbing; the translation quality
 *   lives in SYSTEM_PROMPT. Iterate on it against a real episode, not in the abstract.
 */
import { IS_CHINESE, promptText } from "../../shared/language.ts"

/**
 * Target sentences per request; buildBatches lets a batch reach 1.25× rather than leave a small
 * tail. **Measured 2026-07-31, against 20, which was a guess.**
 *
 * The same 603-line episode, translated twice:
 *
 * | | 20 per request | 300 per request |
 * |---|---|---|
 * | Requests | 31 planned | 3 |
 * | Cost | $3.83 spent | $1.43 |
 * | Result | **failed at request 26, nothing written** | 602 translations written |
 *
 * The fixed prompt was then ~28K tokens a request (now ~2.7K, see claude-cli.ts), so fewer requests
 * was straightforwardly cheaper — the last request of a run translated 2 sentences and still cost $0.13. That was the
 * expected half of the result.
 *
 * The unexpected half is that **20 was the setting that broke.** Captions split a sentence across
 * two lines (28% of lines in that episode), and one such pair straddled the end of a batch: the
 * model merged the two into one Chinese sentence, leaving the batch's last line empty, three
 * attempts running. At 300 the same pair sat mid-batch and was rendered correctly across both
 * lines — 「…往往就是从想起来它当初」 / 「为什么带给你那么多快乐开始的。」 More sentences per
 * request means fewer batch edges for a split sentence to fall across.
 *
 * Long outputs do have their own failure: one 300-line request came back a line short, and its
 * retry was killed on a timeout (`claude exited 143`) before the third attempt succeeded. That is
 * what MAX_ATTEMPTS is for, and it held. 375 was measured too: two 375-line
 * requests took 115s and 147s with no retry, every line filled. Beyond that is untested — a whole
 * 600-line episode in one request would remove the last batch edge but has no measurement behind
 * it, and a failure would cost the entire episode under the all-or-nothing write.
 */
export const DEFAULT_CHUNK = 300
/** Sentences of preceding context handed to the model but not translated. */
export const DEFAULT_OVERLAP = 10

interface Batch<T> {
  context: T[]
  targets: T[]
}

interface EpisodeInfo {
  show?: string | null
  title?: string | null
  description?: string | null
}

const TRANSLATE_PROMPT_ZH = `你在翻译一档英语播客的逐句字幕。读者是中文母语的英语学习者：一边听音频一边读英文，读不懂时看你的译文。译文要让他们一眼明白英语母语者听到这句时接收到的意思，同时能和刚听到的英文对得上。

翻译方法：

- 先结合上下文读懂这一行，再用中文说出这个意思，不逐词对译。
- 信息顺序跟着英文走：中文语法允许的地方按英文说出来的先后排，照英文顺序说不通时才调整。不要把整句重新组织、把几层意思压成一层。
- 有内容的词都要译出来：加强语气的 really、actually、definitely，概括的 basically，表态的 I would say、I think，都是说话人的意思，不是填充。宁可略长，不要比原文少一层意思。
- 口语对口语，像说普通话的人聊天时会说的话；语气中性、标准，因为读者要一看就懂：不用网络流行语（如「翻车」「绝绝子」）、方言和地方说法，不堆成语俗语。动词要具体，不用「弄」「搞」这类万能动词，set up 是「设置」「配置」。

具体规则：

- 纯停顿不译：um、uh、you know，以及卡住时的重复（"it, it"、"that, um, uh"）。you know 不译成「你知道」，um / uh 不译成「嗯」「呃」。
- 有作用的话语标记要译：句尾求认同的 right? →「对吧？」；like、I mean 引出例子或解释时 →「比如」「就是」「我的意思是」；sort of、kind of 缓和语气时 →「有点」「算是」。判断标准：删掉它，意思或语气变没变，变了就译。同一行最多留一两处。
- 改口只译最终说法："of the work, of the sort of token spend…"、"crash test driving, being a crash test dummy" 只译说话人最后选定的那个。
- 比喻、俚语、惯用语译意思，用中文里对等的常用说法：crash test dummy → 小白鼠；on point → 说到点子上；blow up 看语境是「爆火」「发飙」还是「爆炸」。
- 中文不需要的人称代词就省掉。英文的 you / it / that / they 大量是语法必需，照译会很累赘。
- 不补原文没有的连接词。「因此」「然而」「然后」会让译文比原文正式，也多出原文没有的意思。
- 专有名词保留英文：人名、公司名、产品名、团队名、项目名、职位名。Frontier team → Frontier 团队，不译成「前沿团队」。AI 和软件圈里中文也直接说英文的词（agent、token、prompt、模型名）保留英文，agent 不译成「智能体」「代理」。<glossary> 里的译法优先于这一条。
- 一行英文对一行中文，不合并、不拆分。一句话被字幕拆成两行时，每行只译自己那部分，两行连起来读要通顺。

示范（只说明标准，不要套用措辞）：

- And, you know, I've definitely been testing more of the early access models that we've been getting.
  生硬：然后，你知道，我肯定是在多测我们拿到的那些抢先体验模型。
  合适：而且我确实测了更多我们拿到的抢先体验版模型。
- So, you know, I was finding that I was really getting overwhelmed by my browser's, like, tabs and being constantly forced to, like, context switch.
  太碎：就是，你知道，我发现我被浏览器的，就是，标签页搞得焦头烂额，一直被迫，就是，切换上下文。
  太压缩：我发现浏览器的标签页让我应接不暇，一直被迫切换注意力。
  合适：所以我发现，浏览器的标签页真的让我招架不住，一直被迫切换上下文。
- And that also includes, um, crash test driving, being a crash test dummy for some of the things that other people on the Frontier team are building.
  生硬：这还包括，嗯，当碰撞测试的试驾员，给前沿团队其他人在做的一些东西当碰撞测试假人。
  合适：这还包括给 Frontier 团队其他人在做的一些东西当小白鼠。

每个编号的值只放那一行的译文，不加注释。`

const TRANSLATE_PROMPT = `You translate the verbatim captions of an English podcast into {{language}}. The reader is a native {{language}} speaker learning English: they listen, read the English, and look at your translation when they do not follow. It should give them, at a glance, what a native English speaker takes from the line, and still match the English they just heard.

How to translate:

- Read the line in context first, then say that meaning in {{language}}; never word for word.
- Keep the order of the English wherever {{language}} grammar allows it; change it only where that order does not work. Never reorganize a whole sentence or press several meanings into one.
- Translate every word that carries something: emphasis (really, actually, definitely), summing up (basically), stance (I would say, I think) are part of what the speaker means, not filler. Rather a little long than one layer short.
- Spoken for spoken: what people say in conversation, in neutral standard {{language}}. No internet slang, no dialect, no strings of set phrases. Use concrete verbs.

Rules:

- Leave out pure hesitation: um, uh, you know, and repetitions while stuck ("it, it", "that, um, uh").
- Translate discourse markers that do something: right? at the end asking for agreement; like and I mean introducing an example or an explanation; sort of and kind of softening. The test: if the meaning or tone changes without it, translate it. At most one or two per line.
- When the speaker corrects themselves ("of the work, of the sort of token spend…"), translate only the final version.
- Translate what metaphors, slang and idioms mean, with the common {{language}} equivalent.
- Leave out pronouns and connectives {{language}} does not need, and never add a "therefore" or "however" the English does not have.
- Keep proper names in English: people, companies, products, teams, projects, job titles; of a name with an ordinary noun in it, translate only that noun. Words people in software also say in English in {{language}} (agent, token, prompt, model names) stay in English. <glossary> goes before this rule.
- One line of English is one line of {{language}}: never merge or split. When a sentence runs over two lines, translate each line's own part so that the two read well together.

Each number's value is that line's translation only, with no notes.`

export const SYSTEM_PROMPT = promptText(IS_CHINESE ? TRANSLATE_PROMPT_ZH : TRANSLATE_PROMPT)

/**
 * Split sentences into batches of near-equal size, each carrying the preceding `overlap` sentences
 * as read-only context. A tail under a quarter of `chunk` is spread over the batches before it, so
 * no batch exceeds `chunk × 1.25`.
 *
 * @param sentences already deduplicated, in transcript order
 */
export function buildBatches<T>(sentences: T[], { chunk = DEFAULT_CHUNK, overlap = DEFAULT_OVERLAP } = {}): Batch<T>[] {
  if (!Number.isInteger(chunk) || chunk < 1) throw new Error(`chunk must be a positive integer, got ${chunk}`)
  if (!Number.isInteger(overlap) || overlap < 0)
    throw new Error(`overlap must be a non-negative integer, got ${overlap}`)

  const total = sentences.length
  let count = Math.ceil(total / chunk)
  if (count > 1 && (total - (count - 1) * chunk) * 4 < chunk) count--

  const batches: Batch<T>[] = []
  let start = 0
  for (let b = 0; b < count; b++) {
    const end = start + Math.floor(total / count) + (b < total % count ? 1 : 0)
    batches.push({
      context: sentences.slice(Math.max(0, start - overlap), start),
      targets: sentences.slice(start, end),
    })
    start = end
  }
  return batches
}

function episodeBlock({ show, title, description }: EpisodeInfo = {}) {
  const fields = [
    [IS_CHINESE ? "节目" : "Show", show],
    [IS_CHINESE ? "标题" : "Title", title],
    [IS_CHINESE ? "简介" : "Description", description],
  ].filter(([, value]) => value)
  if (!fields.length) return []
  return [
    "<episode>",
    IS_CHINESE
      ? "这一集的信息，只用于理解话题和专有名词，不要翻译，也不要出现在输出里。"
      : "About this episode, only for understanding the topic and the names: do not translate it or put it in the output.",
    ...fields.map(([label, value]) => `${label}${IS_CHINESE ? "：" : ": "}${value}`),
    "</episode>",
    "",
  ]
}

const GLOSSARY_PROMPT_ZH = `你在为一档英语播客的整集字幕准备术语表，交给逐句翻译的人，让同一个词在整集里译法一致。读者是中文母语的英语学习者。

收录三类词：

- 专有名词：人名、公司名、产品名、团队名、项目名、节目名。保留英文原样；带普通名词的只译那个普通名词，例如 Frontier team → Frontier 团队，不译成「前沿团队」。
- 职位和头衔：译成通行的中文，例如 Head of Design → 设计负责人；没有通行译法的保留英文。
- 反复出现、译法可能不统一的术语或这一集特有的叫法。中文圈里习惯直接说英文的（agent、token、prompt 这类）保留英文，agent 不译成「智能体」；其余给一个准确、常用、语气中性的中文译法。

普通词汇、只出现一次且怎么译都不会错的词不收。最多 40 条。

term 照字幕里的写法；rendering 只写译法本身，不加括注或说明，例如 token → token。没有需要统一的词就给空列表。`

const GLOSSARY_PROMPT = `You prepare the glossary for one podcast episode's captions, for the translator who puts them into {{language}} line by line, so that a word is rendered the same way throughout. The reader is a native {{language}} speaker learning English.

Include two kinds of words:

- Proper names: people, companies, products, teams, projects, shows. Keep them in English; of a name with an ordinary noun in it, translate only that noun. Job titles get their usual {{language}} rendering, and stay in English when there is none.
- Terms that come up repeatedly and could be rendered in more than one way, and expressions particular to this episode. Words people also say in English in {{language}} (agent, token, prompt) stay in English; the rest get one accurate, common, neutral rendering.

Leave out ordinary words, and words that appear once and cannot go wrong. At most 40 entries.

term is written as in the captions; rendering is the rendering alone, with no note or bracket, such as token → token. With nothing to keep consistent, the list is empty.`

export const GLOSSARY_SYSTEM_PROMPT = promptText(IS_CHINESE ? GLOSSARY_PROMPT_ZH : GLOSSARY_PROMPT)

export function buildGlossaryPrompt(sentences: string[], episode?: EpisodeInfo) {
  return [...episodeBlock(episode), "<transcript>", ...sentences, "</transcript>"].join("\n")
}

export const GLOSSARY_SCHEMA = {
  type: "object",
  properties: {
    terms: {
      type: "array",
      items: {
        type: "object",
        properties: { term: { type: "string" }, rendering: { type: "string" } },
        required: ["term", "rendering"],
        additionalProperties: false,
      },
    },
  },
  required: ["terms"],
  additionalProperties: false,
}

export function parseGlossary(answer) {
  if (!Array.isArray(answer?.terms)) throw new Error('expected {"terms": [...]}')

  const out: Record<string, string> = {}
  for (const { term, rendering } of answer.terms) {
    if (typeof term !== "string" || typeof rendering !== "string" || !rendering.trim() || !term.trim())
      throw new Error(`glossary entry ${JSON.stringify(term)} has no usable rendering`)
    out[term.trim()] = rendering.trim()
  }
  return out
}

function glossaryBlock(glossary: Record<string, string> | null | undefined) {
  const entries = Object.entries(glossary ?? {})
  if (!entries.length) return []
  return [
    "<glossary>",
    IS_CHINESE
      ? "这一集的统一译法。下面的词出现时按这里的译法翻译；表本身不要翻译，也不要出现在输出里。"
      : "How these words are rendered throughout this episode. Use these renderings; do not translate the list itself or put it in the output.",
    ...entries.map(([term, rendering]) => `${term} → ${rendering}`),
    "</glossary>",
    "",
  ]
}

export function buildUserPrompt(
  { context, targets }: Batch<string>,
  episode?: EpisodeInfo,
  glossary?: Record<string, string> | null,
) {
  const numbered = targets.map((t, i) => `${i + 1}. ${t}`).join("\n")
  const translate = ["<translate>", numbered, "</translate>"]
  const read = context.length
    ? [
        "<context>",
        IS_CHINESE
          ? "以下是紧接在前的内容，只用于理解语境，不要翻译，也不要出现在输出里。"
          : "The lines just before, for context only: do not translate them or put them in the output.",
        ...context,
        "</context>",
        "",
      ]
    : []
  return [...episodeBlock(episode), ...glossaryBlock(glossary), ...read, ...translate].join("\n")
}

/** Pull the JSON object out of a free-text model reply that may be fenced or padded with prose. */
export function extractJson(raw: string) {
  const unfenced = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "")
  try {
    return JSON.parse(unfenced)
  } catch {
    // Prose before or after the object: take the outermost braces and retry once.
    const start = unfenced.indexOf("{")
    const end = unfenced.lastIndexOf("}")
    if (start === -1 || end <= start) throw new Error("no JSON object found in reply")
    return JSON.parse(unfenced.slice(start, end + 1))
  }
}

export const translationSchema = (count: number) => {
  const keys = Array.from({ length: count }, (_, i) => String(i + 1))
  return {
    type: "object",
    properties: Object.fromEntries(keys.map(key => [key, { type: "string" }])),
    required: keys,
    additionalProperties: false,
  }
}

/**
 * Validate a structured answer against the batch it answers and return translations in target order.
 *
 * Throws on anything short of a complete, well-formed answer. The caller retries the batch; a
 * partial result is never worth keeping, because the numbering is the only thing tying
 * translations back to their sentences.
 *
 * @param parsed the `structured_output` of a call made with `translationSchema(count)`
 * @param count how many sentences the batch asked about
 */
export function parseTranslations(parsed: unknown, count: number): string[] {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(
      `expected a JSON object, got ${parsed === null ? "null" : Array.isArray(parsed) ? "an array" : typeof parsed}`,
    )

  const out: string[] = []
  const missing: number[] = []
  for (let i = 1; i <= count; i++) {
    const value = (parsed as Record<string, unknown>)[String(i)]
    if (typeof value !== "string" || !value.trim()) missing.push(i)
    else out.push(value.trim())
  }
  if (missing.length) throw new Error(`reply is missing or empty at line(s) ${missing.join(", ")} of ${count}`)

  const extra = Object.keys(parsed).filter(k => !/^\d+$/.test(k) || Number(k) < 1 || Number(k) > count)
  if (extra.length) throw new Error(`reply has unexpected key(s): ${extra.join(", ")}`)

  return out
}
