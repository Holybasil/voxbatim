export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export const localDayKey = (value: Date): string => {
  const month = `${value.getMonth() + 1}`.padStart(2, "0")
  const day = `${value.getDate()}`.padStart(2, "0")
  return `${value.getFullYear()}-${month}-${day}`
}

export const startOfLocalDay = (value: Date): Date => new Date(value.getFullYear(), value.getMonth(), value.getDate())

export const dayFromKey = (key: string): Date => {
  const [year, month, day] = key.split("-").map(Number)
  return new Date(year, month - 1, day)
}

export const startOfWeek = (value: Date): Date => {
  const day = startOfLocalDay(value)
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7))
  return day
}

export const addDays = (value: Date, count: number): Date => {
  const next = new Date(value)
  next.setDate(next.getDate() + count)
  return next
}

export const msUntilNextDay = (now: Date): number => startOfLocalDay(addDays(now, 1)).getTime() - now.getTime()
