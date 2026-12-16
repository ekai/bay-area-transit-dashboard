import type { TideData } from '../App'
import { parseTime, valueAtTime, useNow, type AxisTick, type CurvePoint } from '../lib/tideCurve'

interface TideCurveChartProps {
  points: CurvePoint[]
  axisTicks: AxisTick[]
  now: number
}

/** Shared SVG wave-chart renderer used by both the daily and weekly tide views. */
export function TideCurveChart({ points, axisTicks, now }: TideCurveChartProps) {
  if (points.length === 0) return null

  const values = points.map((p) => p.value)
  const times = points.map((p) => p.time)
  const minVal = Math.min(...values)
  const maxVal = Math.max(...values)
  const range = maxVal - minVal || 1
  const minTime = times[0]
  const maxTime = times[times.length - 1]
  const timeRange = maxTime - minTime || 1

  const width = 400
  const height = 80
  const padding = { top: 8, right: 8, bottom: 8, left: 8 }
  const chartWidth = width - padding.left - padding.right
  const chartHeight = height - padding.top - padding.bottom

  const x = (t: number) => padding.left + ((t - minTime) / timeRange) * chartWidth
  const y = (v: number) => padding.top + chartHeight - ((v - minVal) / range) * chartHeight

  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(p.time)} ${y(p.value)}`).join(' ')

  const nowInRange = now >= minTime && now <= maxTime
  const nowX = nowInRange ? x(now) : null
  const nowValue = nowInRange ? valueAtTime(times, values, now) : null
  const nowY = nowValue !== null ? y(nowValue) : null
  /** Keeps the floating label and axis ticks from running past the chart edges. */
  const clampPct = (t: number) => Math.min(96, Math.max(4, ((t - minTime) / timeRange) * 100))
  const nowLabelPct = nowX !== null ? clampPct(now) : null

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-20 text-sky-500"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="tideWaveGrad" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="rgb(14 165 233)" stopOpacity="0.3" />
            <stop offset="100%" stopColor="rgb(56 189 248)" stopOpacity="0.6" />
          </linearGradient>
        </defs>
        <path
          d={`${pathD} L ${x(times[times.length - 1])} ${height} L ${x(times[0])} ${height} Z`}
          fill="url(#tideWaveGrad)"
        />
        <path
          d={pathD}
          fill="none"
          stroke="rgb(56 189 248)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {nowX !== null && (
          <line
            x1={nowX}
            y1={padding.top}
            x2={nowX}
            y2={height}
            stroke="rgb(248 250 252)"
            strokeWidth="1"
            strokeDasharray="4 2"
          />
        )}
        {nowX !== null && nowY !== null && (
          <circle
            cx={nowX}
            cy={nowY}
            r="3"
            fill="rgb(248 250 252)"
            stroke="rgb(2 132 199)"
            strokeWidth="1.5"
          />
        )}
      </svg>
      {nowLabelPct !== null && nowValue !== null && (
        <div
          className="absolute top-0.5 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/85 px-1.5 py-0.5 text-[10px] font-semibold text-slate-100 ring-1 ring-sky-500/40 pointer-events-none"
          style={{ left: `${nowLabelPct}%` }}
        >
          Now: {nowValue.toFixed(1)} ft
        </div>
      )}
      <div className="relative mt-1 h-4 text-xs text-slate-500">
        {axisTicks.map((tick, i) => {
          const pct = clampPct(tick.time)
          const align = pct < 8 ? 'left' : pct > 92 ? 'right' : 'center'
          return (
            <span
              key={i}
              className={`absolute whitespace-nowrap ${
                align === 'left' ? '' : align === 'right' ? '-translate-x-full' : '-translate-x-1/2'
              }`}
              style={{ left: `${pct}%` }}
            >
              {tick.label}
            </span>
          )
        })}
      </div>
    </div>
  )
}

interface Props {
  tides: TideData | null
}

export default function TideWaveChart({ tides }: Props) {
  const now = useNow()

  if (!tides?.curve?.length) return null

  const curve = tides.curve
  const points: CurvePoint[] = curve.map((p) => ({ time: parseTime(p.time), value: p.value }))
  const axisTicks: AxisTick[] = [
    { time: points[0].time, label: curve[0]?.time?.slice(11, 16) ?? '—' },
    {
      time: points[points.length - 1].time,
      label: curve[curve.length - 1]?.time?.slice(11, 16) ?? '—',
    },
  ]

  return <TideCurveChart points={points} axisTicks={axisTicks} now={now} />
}
