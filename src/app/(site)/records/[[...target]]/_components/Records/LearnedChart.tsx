import clsx from "clsx"

import { formatPeriod } from "@/lib/mentor-overview"
import type { LearnedPoint } from "@/lib/records"

const LEFT = 4
const RIGHT = 96
const TOP = 30
const BOTTOM = 90

const anchor = (index: number, count: number) =>
  index === 0 ? "translate-x-0" : index === count - 1 ? "-translate-x-full" : "-translate-x-1/2"

const LearnedChart = ({ points }: { points: readonly LearnedPoint[] }) => {
  const max = Math.max(1, ...points.map(point => point.total))
  const placed = points.map((point, index) => ({
    ...point,
    x: LEFT + ((RIGHT - LEFT) * index) / (points.length - 1),
    y: BOTTOM - ((BOTTOM - TOP) * point.total) / max,
  }))
  const last = placed.length - 1
  return (
    <figure className="flex flex-col gap-2" aria-label={`${points[last].total} expressions learned so far`}>
      <div className="relative h-40" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <line
            x1={LEFT}
            x2={RIGHT}
            y1={BOTTOM}
            y2={BOTTOM}
            className="stroke-fg/15"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          ></line>
          <polyline
            points={placed.map(point => `${point.x},${point.y}`).join(" ")}
            className="fill-none stroke-accent"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          ></polyline>
        </svg>
        {placed.map((point, index) => (
          <span
            key={point.start}
            className={clsx(
              "absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent",
              index === last ? "size-2.5" : "size-1.5",
            )}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
          ></span>
        ))}
        {placed.map((point, index) => (
          <span
            key={`${point.start}-label`}
            className={clsx(
              "absolute -translate-y-full pb-2 text-label whitespace-nowrap",
              anchor(index, placed.length),
              index === last ? "font-medium text-fg" : "text-fg-muted",
            )}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
          >
            <span className="font-num">{point.total}</span>
            {index === last && " learned"}
          </span>
        ))}
      </div>
      <div className="relative h-4" aria-hidden="true">
        {placed.map((point, index) => (
          <span
            key={point.start}
            className={clsx("absolute top-0 text-label whitespace-nowrap text-fg-muted", anchor(index, placed.length))}
            style={{ left: `${point.x}%` }}
          >
            {formatPeriod(point.start)}
          </span>
        ))}
      </div>
    </figure>
  )
}

export default LearnedChart
