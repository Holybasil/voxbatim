export const GOOGLE = "google"

export const newAccountId = (provider: string, providerUserId: string, randomId: () => string) =>
  provider === GOOGLE ? providerUserId : randomId()
