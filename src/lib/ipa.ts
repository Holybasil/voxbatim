import { type Span, piecesOf, respellPiece } from "../../shared/shadow.ts"

export { respellPiece }

export const respelledPieces = (names: readonly string[], spans: readonly Span[]) =>
  piecesOf(names, spans).map(units => respellPiece(names, units))
