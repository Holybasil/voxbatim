export interface Arrival {
  unitId: string
  gone: boolean | null
}

export const awaitArrival = (unitId: string): Arrival => ({ unitId, gone: null })

export const settleArrival = (arrival: Arrival | null, gone: (unitId: string) => boolean): Arrival | null =>
  arrival === null || arrival.gone !== null ? arrival : { unitId: arrival.unitId, gone: gone(arrival.unitId) }

export const arrivalGone = (arrival: Arrival | null, held: (unitId: string) => boolean) =>
  arrival?.gone === true && !held(arrival.unitId)
