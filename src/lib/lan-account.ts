import { randomUUID } from "node:crypto"
import { readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import type { Session } from "./auth-config"
import { LAN_ACCOUNT_FILE, parseLanAccount } from "./lan-sign-in"

const accountPath = () => path.join(process.cwd(), LAN_ACCOUNT_FILE)

export const readLanAccount = async (): Promise<Session | null> => {
  try {
    return parseLanAccount(await readFile(accountPath(), "utf8"))
  } catch {
    return null
  }
}

export const writeLanAccount = async ({ sub, email, name, picture, account }: Session) => {
  const target = accountPath()
  const staging = `${target}.${randomUUID()}.tmp`
  await writeFile(staging, JSON.stringify({ sub, email, name, picture, account }))
  await rename(staging, target)
}
