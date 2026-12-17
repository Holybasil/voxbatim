import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

export function usageOf(source) {
  const block = source.match(/^\/\*\*\n([\s\S]*?)\n \*\//m)
  return block ? block[1].replace(/^ \*(?: |$)/gm, "") : ""
}

export function readArgs(argv, options, { allowPositionals = false } = {}) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { ...options, help: { type: "boolean", short: "h" } },
      allowPositionals,
      strict: true,
    })
    return values.help ? { help: true } : { values, positionals }
  } catch (err) {
    return { error: err.message }
  }
}

export function cliArgs(scriptUrl, options, { allowPositionals = false, badArgsExit = 2 } = {}) {
  const parsed = readArgs(process.argv.slice(2), options, { allowPositionals })
  if (!parsed.help && !parsed.error) return parsed
  const usage = usageOf(readFileSync(fileURLToPath(scriptUrl), "utf-8"))
  if (parsed.help) {
    console.log(usage)
    process.exit(0)
  }
  console.error(`✗ ${parsed.error}\n\n${usage}`)
  process.exit(badArgsExit)
}
