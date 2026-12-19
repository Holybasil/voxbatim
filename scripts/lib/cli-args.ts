import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { type ParseArgsOptionsConfig, parseArgs } from "node:util"

export function usageOf(source: string) {
  const block = source.match(/^\/\*\*\n([\s\S]*?)\n \*\//m)
  return block ? block[1].replace(/^ \*(?: |$)/gm, "") : ""
}

export function readArgs<O extends ParseArgsOptionsConfig>(
  argv: string[],
  options: O,
  { allowPositionals = false } = {},
) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { ...options, help: { type: "boolean", short: "h" } as const },
      allowPositionals,
      strict: true,
    })
    return (values as { help?: boolean }).help ? { help: true } : { values, positionals }
  } catch (err) {
    return { error: (err as Error).message }
  }
}

export function cliArgs<O extends ParseArgsOptionsConfig>(
  scriptUrl: string,
  options: O,
  { allowPositionals = false, badArgsExit = 2 } = {},
) {
  const parsed = readArgs(process.argv.slice(2), options, { allowPositionals })
  if (!parsed.help && !parsed.error)
    return parsed as { values: NonNullable<typeof parsed.values>; positionals: string[] }
  const usage = usageOf(readFileSync(fileURLToPath(scriptUrl), "utf-8"))
  if (parsed.help) {
    console.log(usage)
    process.exit(0)
  }
  console.error(`✗ ${parsed.error}\n\n${usage}`)
  process.exit(badArgsExit)
}
