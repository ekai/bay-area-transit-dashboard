import { useId, useState, type CSSProperties, type PointerEvent } from 'react'
import type { RainOutlook, WeatherData } from '../App'
import { useNow } from '../lib/time'

type Slot = RainOutlook['slots'][number]
type Intensity = RainOutlook['intensity']
type Current = NonNullable<WeatherData['current']>

const SLOT_MS = 15 * 60 * 1000
const MM_PER_IN = 25.4
/** 7.6 mm an hour, where rain counts as heavy: the bars reach the top there, or at the peak. */
const HEAVY_SLOT_MM = 1.9

/** How each strength falls into the jar. */
const FALL: Record<Intensity, { drops: number; seconds: number; length: number }> = {
  light: { drops: 5, seconds: 1.5, length: 4 },
  moderate: { drops: 10, seconds: 1, length: 6 },
  heavy: { drops: 18, seconds: 0.6, length: 9 },
}
const LEVEL: Record<Intensity, number> = { light: 1, moderate: 2, heavy: 3 }

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1)

/** "0.42 in"; under a hundredth is what forecasters call a trace. */
function inches(mm: number): string {
  const n = mm / MM_PER_IN
  return n < 0.005 ? 'a trace' : `${n.toFixed(2)} in`
}

/** What has fallen is the forecast's own estimate, not a measurement. */
const about = (mm: number) => inches(mm).replace(/^\d/, '~$&')

/** "in 45 min" under an hour, then to the half hour: "in 1½ hr". */
function inTime(ms: number): string {
  const min = Math.max(5, Math.round(ms / 60_000 / 5) * 5)
  if (min < 60) return `in ${min} min`
  const halves = Math.round(min / 30)
  return `in ${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} hr`
}

/** How hard the current conditions say it's raining; null when they say it isn't. */
function rainingNow({ condition, description }: Current): Intensity | null {
  if (!['Rain', 'Drizzle', 'Thunderstorm'].includes(condition)) return null
  if (condition === 'Drizzle' || /light|drizzle/i.test(description)) return 'light'
  return /heavy|extreme/i.test(description) ? 'heavy' : 'moderate'
}

/** The jar's inside, in the drawing's own units. */
const JAR = { left: 5, right: 55, top: 34, bottom: 96 }
/** What a full jar holds, in inches: the smallest that fits the whole spell. */
const JAR_SIZES = [0.5, 1, 2, 4, 8, 16]

function Duck({ umbrella }: { umbrella: boolean }) {
  return (
    <g>
      {umbrella && (
        <g>
          <path d="M1 -4V-23" stroke="#cbd5e1" strokeWidth="1.2" />
          <path
            d="M-13 -21a14 10 0 0 1 28 0q-3.5 -3 -7 0q-3.5 -3 -7 0q-3.5 -3 -7 0q-3.5 -3 -7 0Z"
            fill="#f87171"
          />
        </g>
      )}
      <path d="M-11 -5q-2 -4 -1 -5q4 3 8 2q8 -2 13 2q1 9 -9 9q-9 0 -11 -8Z" fill="#fbbf24" />
      <circle cx="6" cy="-10" r="5" fill="#fbbf24" />
      <path d="M10 -11l5 1.5q-1 2.5 -5 1.8Z" fill="#f97316" />
      <circle cx="7.5" cy="-11.5" r="0.9" fill="#0f172a" />
      <path
        d="M-6 -4q4 3 8 -0.5"
        stroke="#d97706"
        strokeWidth="1.1"
        fill="none"
        strokeLinecap="round"
      />
    </g>
  )
}

/**
 * A jar left out in the rain. The water is what has fallen so far, the dashed line is where the
 * forecast says it ends up, and the drops fall as hard as it's raining now.
 */
function Jar({ fallen, total, now }: { fallen: number; total: number; now: Intensity | null }) {
  const clip = useId()
  /** Counts taps, so each one replays the hop. */
  const [hops, setHops] = useState(0)
  const size = JAR_SIZES.find((s) => s * MM_PER_IN >= total) ?? JAR_SIZES[JAR_SIZES.length - 1]
  const y = (mm: number) =>
    JAR.bottom - Math.min(1, mm / (size * MM_PER_IN)) * (JAR.bottom - JAR.top - 6)
  const level = y(fallen)
  const fall = now && FALL[now]

  return (
    <button
      type="button"
      onClick={() => setHops((n) => n + 1)}
      aria-label="Say hello to the duck"
      className="relative w-[5.25rem] shrink-0 self-center rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
    >
      {hops > 0 && (
        <span
          key={hops}
          aria-hidden
          className="rain-quack absolute left-7 top-3 z-10 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-900"
        >
          Quack!
        </span>
      )}
      <svg viewBox="0 -3 78 103" className="block w-full" aria-hidden>
        <defs>
          <clipPath id={`${clip}-air`}>
            <rect x="0" y="16" width="78" height={level - 16} />
          </clipPath>
          <clipPath id={`${clip}-jar`}>
            <rect
              x={JAR.left}
              y={JAR.top - 14}
              width={JAR.right - JAR.left}
              height={JAR.bottom - JAR.top + 14}
              rx="6"
            />
          </clipPath>
        </defs>

        {fall && (
          <g
            clipPath={`url(#${clip}-air)`}
            stroke="#7dd3fc"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            {Array.from({ length: fall.drops }, (_, i) => {
              /** Spread evenly but out of order, so the drops don't fall in a row. */
              const at = ((i * 7 + 3) % fall.drops) / fall.drops
              return (
                <line
                  key={i}
                  className="rain-drop"
                  x1={JAR.left + 5 + ((i + 0.5) / fall.drops) * (JAR.right - JAR.left - 10)}
                  x2={JAR.left + 5 + ((i + 0.5) / fall.drops) * (JAR.right - JAR.left - 10)}
                  y1={16 - fall.length}
                  y2="16"
                  style={
                    {
                      '--fall': `${level - 16 + fall.length}px`,
                      '--at': at,
                      animationDuration: `${fall.seconds}s`,
                      animationDelay: `${-at * fall.seconds}s`,
                    } as CSSProperties
                  }
                />
              )
            })}
          </g>
        )}

        {total > 0 && (
          <line
            x1={JAR.left}
            x2={JAR.right}
            y1={y(total)}
            y2={y(total)}
            stroke="#e2e8f0"
            strokeOpacity="0.8"
            strokeDasharray="2.5 2.5"
          />
        )}

        <g clipPath={`url(#${clip}-jar)`}>
          <g className="rain-bob">
            <g key={hops} className={hops > 0 ? 'rain-hop' : undefined}>
              <g
                transform={`translate(${(JAR.left + JAR.right) / 2} ${level + (fallen > 0 ? 1 : -4)})`}
              >
                <Duck umbrella={now === 'heavy'} />
              </g>
            </g>
          </g>
          {fallen > 0 && (
            <path
              className="rain-wave"
              d={`M-20 ${level}${'q5 -2.4 10 0t10 0'.repeat(6)}V100H-20Z`}
              fill="#0ea5e9"
              fillOpacity="0.55"
            />
          )}
        </g>

        {/** Quarter marks up the side; the top one says how much a full jar is. */}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1={JAR.right - (f === 1 || f === 0.5 ? 7 : 4)}
            x2={JAR.right}
            y1={y(f * size * MM_PER_IN)}
            y2={y(f * size * MM_PER_IN)}
            stroke="#64748b"
          />
        ))}
        <text x={JAR.right + 4} y={y(size * MM_PER_IN) + 3} fontSize="8" fill="#94a3b8">
          {size === 0.5 ? '½' : size} in
        </text>
        <path
          d={`M${JAR.left - 2} ${JAR.top - 8}q2 2 2 5V${JAR.bottom - 6}q0 7 7 7H${JAR.right - 7}q7 0 7 -7V${JAR.top - 3}q0 -3 2 -5`}
          fill="none"
          stroke="#94a3b8"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M15 18a7 7 0 0 1 -0.5 -13.9a9 9 0 0 1 15.5 -1.6a8 8 0 0 1 13.5 2.6a6.6 6.6 0 0 1 1 12.9Z"
          fill={now === 'heavy' ? '#64748b' : now ? '#94a3b8' : '#cbd5e1'}
        />
      </svg>
    </button>
  )
}

/** How hard it rains each quarter hour until it eases. Touch or hover one to read it below. */
function Strengths({ slots, rain, now }: { slots: Slot[]; rain: RainOutlook; now: number }) {
  const [picked, setPicked] = useState<number | null>(null)
  const top = Math.max(HEAVY_SLOT_MM, ...slots.map((s) => s.mm))
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.floor(((e.clientX - box.left) / box.width) * slots.length)
    setPicked(Math.min(slots.length - 1, Math.max(0, i)))
  }
  const slot = picked === null ? undefined : slots[picked]

  return (
    <div>
      <div
        className="flex h-10 touch-pan-y items-end gap-px border-b border-slate-600"
        role="img"
        aria-label={`Strength every 15 minutes, ${rain.intensity} at its heaviest`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setPicked(null)}
      >
        {slots.map((s, i) => (
          <span key={s.start} className="flex h-full flex-1 items-end justify-center">
            <span
              className={`w-full max-w-4 rounded-t-sm ${i === picked ? 'bg-sky-200' : 'bg-sky-400'}`}
              style={{ height: s.intensity ? `${Math.max(6, (s.mm / top) * 100)}%` : 0 }}
            />
          </span>
        ))}
      </div>
      <p className="mt-1 flex justify-between whitespace-nowrap text-[11px] tabular-nums text-slate-400">
        {slot ? (
          <span className="text-slate-200">
            {slot.label} · {slot.intensity ?? 'dry'}
          </span>
        ) : (
          <>
            <span>{slots[0].start <= now ? 'Now' : slots[0].label}</span>
            <span>
              {rain.end === null
                ? 'and on →'
                : `${rain.endsAtNight ? '🌙' : '☀️'} ${rain.endLabel}`}
            </span>
          </>
        )}
      </p>
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-slate-400">{label}</dt>
      <dd>
        <span className="block text-sm font-semibold text-slate-100 tabular-nums">{value}</span>
        <span className="block text-[11px] leading-tight text-slate-400">{note}</span>
      </dd>
    </div>
  )
}

/**
 * Rain falling now or due within 12 hours: how hard, how much, and when it stops. What it's doing
 * now is from the current conditions, since the forecast can miss that; the rest is the server's
 * 15-minute forecast. Its times are absolute, so all of this stays right between refreshes.
 */
export default function RainGauge({
  rain,
  current,
}: {
  rain: RainOutlook | null | undefined
  current: Current | null
}) {
  const now = useNow()
  const slots = rain?.slots ?? []
  const ahead = slots.filter((s) => s.start + SLOT_MS > now)
  const next = ahead.find((s) => s.intensity)
  /** What the forecast has for this quarter hour. */
  const forecastNow = next && next.start <= now ? next.intensity : null
  const strength = current ? rainingNow(current) : forecastNow
  if (!strength && !next) return null

  const total = slots.reduce((sum, s) => sum + s.mm, 0)
  const toCome = ahead.reduce(
    (sum, s) => sum + s.mm * Math.min(1, (s.start + SLOT_MS - now) / SLOT_MS),
    0
  )
  const fallen = Math.max(0, total - toCome)
  const begun = slots.length > 0 && slots[0].start <= now
  const harder = strength && (!forecastNow || LEVEL[strength] > LEVEL[forecastNow])
  /** The first quarter hour as heavy as it gets, when that's a step up from now. */
  const worse =
    rain && strength && LEVEL[rain.intensity] > LEVEL[strength]
      ? ahead.find((s) => s.intensity === rain.intensity)
      : undefined

  const headline = strength
    ? 'Raining now'
    : forecastNow
      ? 'Rain due about now'
      : begun
        ? `A break until ${next?.label}`
        : `Rain around ${next?.label}`
  const chance = rain && rain.chance !== null ? `${rain.chance}% chance` : null
  const aside = !next
    ? 'The forecast says it should be dry, so there’s no telling when it ends'
    : harder
      ? 'Harder than forecast, so it may run late'
      : strength
        ? null
        : [forecastNow ? null : inTime(next.start - now), chance].filter(Boolean).join(' · ')

  return (
    <section
      aria-label="Rain"
      className="mb-4 rounded-lg bg-sky-500/10 px-3 py-2.5 ring-1 ring-sky-500/30"
    >
      <div className="flex gap-2">
        <Jar fallen={fallen} total={total} now={strength} />
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-sky-200">{headline}</p>
            {aside && <p className="text-xs text-sky-200/70">{aside}</p>}
          </div>
          {rain && next && <Strengths slots={ahead} rain={rain} now={now} />}
        </div>
      </div>
      {rain && next && (
        <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-sky-500/20 pt-2">
          <Stat
            label="Strength"
            value={capitalize(strength ?? rain.intensity)}
            note={
              worse
                ? `${rain.intensity} by ${worse.label}`
                : strength
                  ? 'right now'
                  : 'at its heaviest'
            }
          />
          <Stat
            label="To come"
            value={capitalize(inches(toCome))}
            note={begun ? `${about(fallen)} so far` : 'in all'}
          />
          <Stat
            label="Ends"
            value={rain.endLabel ?? 'Not yet'}
            note={rain.end === null ? '12+ hours to go' : inTime(rain.end - now)}
          />
        </dl>
      )}
    </section>
  )
}
