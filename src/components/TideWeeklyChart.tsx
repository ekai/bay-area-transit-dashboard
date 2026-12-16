import type { TideData, TideDay } from '../App'
import { buildInterpolatedCurve, parseTime, useNow, type AxisTick } from '../lib/tideCurve'
import { TideCurveChart } from './TideWaveChart'

/** "Tomorrow" is wide enough to collide with its neighbors in a 1/7th-width slot, so the chart axis
 * uses plain weekday abbreviations for every day — "Today"/"Tomorrow" stay on the list headings below. */
function shortWeekday(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' })
}

function buildWeeklyAxisTicks(weekly: TideDay[]): AxisTick[] {
  return weekly
    .filter((day) => day.predictions.length > 0)
    .map((day) => {
      const times = day.predictions.map((p) => parseTime(p.time))
      return {
        time: (Math.min(...times) + Math.max(...times)) / 2,
        label: shortWeekday(day.date),
      }
    })
}

interface Props {
  tides: TideData | null
}

export default function TideWeeklyChart({ tides }: Props) {
  const now = useNow()

  if (!tides?.weekly?.length) return null

  const points = buildInterpolatedCurve(tides.weekly)
  if (points.length === 0) return null
  const axisTicks = buildWeeklyAxisTicks(tides.weekly)

  return <TideCurveChart points={points} axisTicks={axisTicks} now={now} />
}
