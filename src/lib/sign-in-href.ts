import { safeReturnPath } from "./return-path"

export const signInHref = (from: string | null | undefined) =>
  `/api/auth/google?from=${encodeURIComponent(safeReturnPath(from))}`
