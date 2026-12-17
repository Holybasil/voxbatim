import { createSerializer, parseAsString } from "nuqs"

import { RECORDS_PATH } from "./records-route"

export const unitParams = { unit: parseAsString }

const serializeUnit = createSerializer(unitParams)

export const unitHref = (unitId: string) => serializeUnit(RECORDS_PATH, { unit: unitId })
