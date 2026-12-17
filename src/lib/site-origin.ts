export const DEVELOPMENT_ORIGIN = "http://localhost:3001"

export const siteOrigin = (explicit?: string, vercelHost?: string) =>
  explicit?.trim().replace(/\/+$/, "") || (vercelHost ? `https://${vercelHost}` : DEVELOPMENT_ORIGIN)

export const PRODUCTION_ORIGIN = siteOrigin(
  process.env.NEXT_PUBLIC_SITE_ORIGIN,
  process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL,
)
