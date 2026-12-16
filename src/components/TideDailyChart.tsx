import type { TideDay } from '../App'
import {
  buildInterpolatedCurve,
  parseTime,
  formatClockTime,
  useNow,
  type AxisTick,
} from '../lib/tideCurve'
import { TideCurveChart } from './TideWaveChart'

interface Props {
  day: TideDay | undefined
}

export default function TideDailyChart({ day }: Props) {
  const now = useNow()

  if (!day || day.predictions.length === 0) return null

  const points = buildInterpolatedCurve([day])
  if (points.length === 0) return null

  const first = day.predictions[0]
  const last = day.predictions[day.predictions.length - 1]
  const axisTicks: AxisTick[] = [
    { time: parseTime(first.time), label: formatClockTime(first.time.split(' ')[1] ?? '') },
    { time: parseTime(last.time), label: formatClockTime(last.time.split(' ')[1] ?? '') },
  ]

  return <TideCurveChart points={points} axisTicks={axisTicks} now={now} />
}
