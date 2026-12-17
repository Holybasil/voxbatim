export const unseenCount = ({
  day,
  week,
}: {
  day: { seen: boolean; empty: boolean } | null
  week: { seen: boolean } | null
}) => (day && !day.seen && !day.empty ? 1 : 0) + (week && !week.seen ? 1 : 0)
