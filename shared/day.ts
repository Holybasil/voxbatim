import settings from "./settings.json" with { type: "json" }

const HOUR_MS = 3_600_000

export const learnerDayFor = (utcOffset: number) => {
  if (!Number.isInteger(utcOffset) || utcOffset < -12 || utcOffset > 14)
    throw new Error("shared/settings.json: utcOffset is whole hours from UTC, -12 to 14")
  const hours = Math.abs(utcOffset)
  return {
    utcOffset,
    zone: utcOffset === 0 ? "Etc/GMT" : `Etc/GMT${utcOffset > 0 ? "-" : "+"}${hours}`,
    label: utcOffset === 0 ? "UTC" : `UTC${utcOffset > 0 ? "+" : "-"}${hours}`,
    dayKey: (date: Date) => new Date(date.getTime() + utcOffset * HOUR_MS).toISOString().slice(0, 10),
    dayStartOf: (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - utcOffset * HOUR_MS),
  }
}

export const {
  utcOffset: LEARNER_OFFSET,
  zone: LEARNER_ZONE,
  label: LEARNER_UTC,
  dayKey,
  dayStartOf,
} = learnerDayFor(settings.utcOffset)
