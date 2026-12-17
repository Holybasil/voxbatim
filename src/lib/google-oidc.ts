import * as client from "openid-client"
import "server-only"

import { type AuthConfig, GOOGLE_ISSUER } from "./auth-config"

let configuration: Promise<client.Configuration> | null = null
let configuredFor = ""

export const googleConfiguration = (config: AuthConfig): Promise<client.Configuration> => {
  const key = `${config.clientId}\0${config.clientSecret}`
  if (configuration && configuredFor === key) return configuration
  configuredFor = key
  configuration = client.discovery(new URL(GOOGLE_ISSUER), config.clientId, config.clientSecret).catch(error => {
    configuration = null
    throw error
  })
  return configuration
}
