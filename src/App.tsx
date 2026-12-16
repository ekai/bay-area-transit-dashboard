import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useNow, formatTimeAgo } from './lib/time'
import { reloadOnReturn } from './lib/visibility'
import { watchCardLinks } from './lib/cardLink'
import { loadFarCards, rememberFarCards } from './lib/farCards'
import { agencyList } from './lib/transit'
import WeatherCard from './components/WeatherCard'
import InternetStatus from './components/InternetStatus'
import SkyTidesCard from './components/SkyTidesCard'
import FerryCard from './components/FerryCard'
import BARTCard from './components/BARTCard'
import ActransitCard from './components/ActransitCard'
import TrafficCard from './components/TrafficCard'
import SortableCardGrid from './components/SortableCardGrid'
import NotificationToggle from './components/NotificationToggle'
import CardCustomizer from './components/CardCustomizer'
import CardJump from './components/CardJump'
import HomeSetup from './components/HomeSetup'
import IconButton from './components/IconButton'
import type { KeyName } from './components/NeedsKey'
import TransitCard from './components/TransitCard'

const API_BASE = '/api'
/** This device's own Weather place. Named from when only ZIPs were accepted; kept so saved choices carry over. */
const PLACE_STORAGE_KEY = 'weatherZip'

/** A commute destination picked on the Traffic card; absent means the household's own. */
export interface TrafficDestination {
  /** What the card calls it: a place name as typed ("Oracle Park"), or a tidied address. */
  label: string
  /** The street address, when `label` is a place name rather than an address. */
  address?: string
  lat: number
  lng: number
}

const DESTINATION_STORAGE_KEY = 'trafficDestination'

function loadStoredDestination(): TrafficDestination | null {
  try {
    const raw = localStorage.getItem(DESTINATION_STORAGE_KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<TrafficDestination>
    /** Anything malformed (an older format, hand-edited storage) falls back to the default. */
    return typeof d.label === 'string' && Number.isFinite(d.lat) && Number.isFinite(d.lng)
      ? {
          label: d.label,
          ...(typeof d.address === 'string' && d.address ? { address: d.address } : {}),
          lat: d.lat as number,
          lng: d.lng as number,
        }
      : null
  } catch {
    return null
  }
}

/** Default card order; a dragged order is saved per device. */
const CARD_IDS = [
  'weather',
  'tides',
  'ferry',
  'bart',
  'actransit',
  'traffic',
  'transit',
  'caltrain',
] as const
type CardId = (typeof CARD_IDS)[number]
const CARD_ORDER_STORAGE_KEY = 'cardOrder'

const isCardId = (v: unknown): v is CardId => CARD_IDS.includes(v as CardId)

/**
 * The saved order, minus ids no longer in use, plus any cards added since it was saved (at the
 * end, so a new card doesn't shuffle a layout someone arranged).
 */
function loadCardOrder(): CardId[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? 'null')
    if (Array.isArray(raw)) {
      const saved = [...new Set(raw.filter(isCardId))]
      return [...saved, ...CARD_IDS.filter((id) => !saved.includes(id))]
    }
  } catch {
    /** Unreadable or storage disabled: the default order. */
  }
  return [...CARD_IDS]
}

const isDefaultOrder = (order: readonly string[]) => order.every((id, i) => id === CARD_IDS[i])

/** 511's ids for the operators on the Buses & Light Rail card. */
const LOCAL_TRANSIT = 'SF,SC,GG,MA'

/** Names for the "Customize cards" panel. */
const CARD_LABELS: Record<CardId, { label: string; icon: string; about?: string }> = {
  weather: { label: 'Weather', icon: '🌤️' },
  tides: { label: 'Sun, Moon & Tides', icon: '🌙' },
  ferry: { label: 'Ferry', icon: '⛴️' },
  bart: { label: 'BART', icon: '🚇' },
  actransit: { label: 'AC Transit', icon: '🚌' },
  traffic: { label: 'Traffic', icon: '🚗' },
  transit: { label: 'Buses & Light Rail', icon: '🚏', about: agencyList(LOCAL_TRANSIT) },
  caltrain: { label: 'Caltrain', icon: '🚆' },
}

const HIDDEN_CARDS_STORAGE_KEY = 'hiddenCards'
/** Cards turned on here that would otherwise start hidden, having nothing near home. */
const SHOWN_CARDS_STORAGE_KEY = 'shownCards'
/** Where the transit cards keep this device's stops. */
const STOPS_STORAGE_KEY = {
  transit: 'transitStops',
  caltrain: 'caltrainStops',
} as const

/**
 * Cards that don't load through the shared effect below: weather and traffic have their own
 * effects, and the transit cards fetch for themselves (so they stop when hidden and unmounted).
 */
const SELF_LOADING: CardId[] = ['weather', 'traffic', 'transit', 'caltrain']

/** Cards turned off, or on, on this device. */
function loadCardList(key: string): CardId[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(raw)) return [...new Set(raw.filter(isCardId))]
  } catch {
    /** Unreadable or storage disabled: no choices made. */
  }
  return []
}

function saveCardList(key: string, ids: CardId[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    /** Storage disabled — the choice still applies for this session. */
  }
}

const hasStops = (id: CardId): id is keyof typeof STOPS_STORAGE_KEY => id in STOPS_STORAGE_KEY

/** Someone who has picked stops on this device wants the card, however far off they are. */
function hasOwnStops(id: CardId): boolean {
  if (!hasStops(id)) return false
  try {
    return localStorage.getItem(STOPS_STORAGE_KEY[id]) !== null
  } catch {
    return false
  }
}

/**
 * Drag-and-drop only sees the visible cards. Put their new order back into the full order, with
 * hidden cards keeping their slots, so a card turned back on returns where it was.
 */
function mergeVisibleOrder(full: CardId[], visible: CardId[], hidden: CardId[]): CardId[] {
  const next = [...visible]
  return full.map((id) => (hidden.includes(id) ? id : (next.shift() ?? id)))
}

/** A ZIP or city picked on this device; null means the household's home. */
function loadStoredPlace(): string | null {
  try {
    return localStorage.getItem(PLACE_STORAGE_KEY) || null
  } catch {
    return null
  }
}

/** `GET /api/settings` — the household's choices, which every device starts from. */
export interface HouseholdSettings {
  /** False until someone answers or skips the first-run question. */
  saved: boolean
  home: { label: string; town: string; weatherPlace: string; lat: number; lng: number }
  commute: TrafficDestination | null
  /** Absent while they follow home. */
  bart?: { from: string; to: string | null }
  buses?: { stop: string; stopName: string; line?: string; label?: string }[]
  roads?: { bridges: string[]; tubes: boolean }
  ferry?: { from: string; to: string }
  /** Ids of the cards with nothing near home. */
  farCards: string[]
}

export interface WeatherForecastDetail {
  time: string
  temp: number
  feelsLike: number
  condition: string
  description: string
  pop: number
  humidity: number
  windSpeed: number
  /** After dark — a clear night gets a moon, not a sun. */
  night?: boolean
}

export interface WeatherData {
  current: { temp: number; feelsLike: number; condition: string; description: string } | null
  forecast?: {
    day: string
    high: number
    low: number
    condition: string
    /** Highest chance of precipitation that day, in percent. */
    pop?: number
    /** Covers only part of the day: the rest of today, or the forecast's cut-off last day. */
    partial?: boolean
    details?: WeatherForecastDetail[]
  }[]
  alerts: { event: string; description: string; sender_name: string }[]
  /** Current US AQI at the place; null when it couldn't be read. */
  airQuality?: { aqi: number; pollutant: string } | null
  /** Spare the Air alert days; absent outside the Bay Area, null when BAAQMD's feed was down. */
  spareTheAir?: { date: string; label: string; status: string }[] | null
  error?: string
  /** The place as asked for: a ZIP or a city name. */
  location?: string
  /** Its name as found: "Alameda" for a ZIP, "Oakland, California" for a city. */
  city?: string
  /** Where that is, for the radar view. */
  coords?: { lat: number; lon: number }
  /** The next rain within 12 hours; null when none is due. */
  rain?: RainOutlook | null
  /** Who the forecast is from, for the credit. */
  source?: { name: string; url: string }
}

/** Shape of server/services/rain-outlook.ts's RainOutlook. */
export interface RainOutlook {
  /** Epoch ms it starts, or started when it's already raining. */
  start: number
  /** When it eases; null when it's still going at the end of the 12-hour window. */
  end: number | null
  intensity: 'light' | 'moderate' | 'heavy'
  /** Highest chance of precipitation during it, in percent. */
  chance: number | null
  /** "4:15 AM", in the place's time zone. */
  startLabel: string
  endLabel: string | null
}

export interface TideDay {
  date: string
  label: string
  predictions: { time: string; value: number; type: 'H' | 'L' }[]
}

export interface TideData {
  /** The NOAA station nearest home, e.g. "Alameda". */
  station?: string
  predictions: { time: string; value: number; type: 'H' | 'L' }[]
  curve?: { time: string; value: number }[]
  isTomorrow?: boolean
  error?: string
  weekly?: TideDay[]
  /** King tides this week and NWS coastal or severe-weather alerts. */
  alerts?: { title: string; detail?: string; url?: string }[]
}

export interface SunData {
  sunrise: string
  sunset: string
  dayLength: string
  /** Present only when a daylight-saving change is 30 days away or less. */
  nextDst?: {
    date: string
    time: string
    direction: 'forward' | 'back'
    minutes: number
    daysAway: number
  }
  error?: string
}

export interface MoonData {
  phase: string | null
  illumination: number | null
  emoji: string
  error?: string
}

/** `GET /api/ferry` */
export interface FerryData {
  /** The chosen ends. "Alameda" is one of two terminals on any given day; FerryDay says which. */
  from?: { id: string; name: string }
  to?: { id: string; name: string }
  /** "SF Bay Ferry". */
  operator?: string
  out?: FerryDirection
  back?: FerryDirection
  /** Those about this route; `url` is the alert's page (server-checked host). */
  alerts?: { header: string; description?: string; url?: string }[]
  /** A page with the route's current notices. */
  alertsUrl?: string
  error?: string
  needsKey?: KeyName
}

export interface FerryDirection {
  /** The next few ("HH:MM"), all on `on`'s day. */
  departures: string[]
  on: FerryDay
  today: FerryDay
  /** The next day with boats; absent when there are none for a week. */
  next?: FerryDay
}

/** One day's full schedule, one way. */
export interface FerryDay {
  /** "Today", "Tomorrow" or "Monday". */
  label: string
  /** Short weekday: "Thu". */
  day: string
  /** "YYYY-MM-DD", for `/api/ferry/day`. */
  date: string
  /** The ends' short names that day. */
  from: string
  to: string
  /** The boarding terminal in full. */
  place: string
  /** "HH:MM", may exceed 24:00 for after-midnight sailings. */
  times: string[]
}

/** `GET /api/ferry/day` — one day's every sailing, one way, between the card's terminals. */
export interface FerryDayTimetable {
  from: string
  to: string
  sailings: {
    /** "HH:MM" leaving; may exceed 24:00 for after-midnight sailings. */
    time: string
    arrive?: string
    /** Stops on the way, short names: ["Oakland"]. */
    via: string[]
    route: string
  }[]
  error?: string
}

export interface BARTData {
  from?: { id: string; name: string; url: string }
  /** null when the card shows every train at the station. */
  to?: { id: string; name: string } | null
  nextTrains: {
    minutes: string
    departureTime?: string
    direction: string
    /** Minutes behind schedule; already reflected in `minutes`. */
    delay?: number
    color?: string | null
    hexcolor?: string | null
    destination?: string | null
  }[]
  advisories: string[]
  /** The boarding station's escalator/elevator outages and access news (parking, closures). */
  stationNotices?: {
    kind: 'escalator' | 'elevator' | 'news'
    title: string
    detail?: string
    url?: string
    date?: string
  }[]
  error?: string
}

export interface ActransitJourneyDetail {
  monitoredStopName: string
  monitoredExpectedAt: string | null
  lastPassedStopName?: string
  onward: { stopName: string; expectedAt: string | null }[]
}

export interface ActransitData {
  route: string
  /** Absent when the section covers every line at the stop. */
  line?: string
  stopName: string
  stopCode: string
  departures: {
    minutes: number
    departureTime: string
    destination: string
    line?: string
    journeyDetail?: ActransitJourneyDetail
    /** Present when the run can be looked up via `/api/actransit/trip`. */
    trip?: { route: string; tripId?: number; tripNumber?: string }
  }[]
  /** `url` is the alert's own page on actransit.org (server-checked to be that host). */
  alerts?: { header: string; description?: string; url?: string }[]
  /** Departures work, but alerts need this key. */
  alertsNeedKey?: KeyName
  source?: string
  error?: string
  /** With `error`: a key that would likely help. */
  needsKey?: KeyName
}

/** `GET /api/actransit/trip` — one bus run's full stop list. */
export interface TripSchedule {
  route: string
  headsign: string
  direction: string
  stops: { stopId: number; name: string; scheduled: string; live?: string; passed: boolean }[]
  hasLive: boolean
  canceled: boolean
  error?: string
}

/** `GET /api/actransit` — one section per stop and line. */
export interface ActransitCombinedData {
  panels: ActransitData[]
  error?: string
  needsKey?: KeyName
}

export interface TrafficData {
  /** Only in responses that asked for drive times (`drive=1`); see driveRefreshMs. */
  drivingTime?: number | null
  reverseDrivingTime?: number | null
  /** The trip's home end, and the household's destination (null when none is set). */
  home?: HouseholdSettings['home']
  commute?: HouseholdSettings['commute']
  /** Those being watched, each with its incidents. */
  bridges: { id: string; name: string; delays: string[] }[]
  /** Whether the Webster/Posey tubes are watched; absent when the server couldn't be reached. */
  tubes?: boolean
  websterPoseyClosures: string[]
  /** Official dot.ca.gov news pages (titles + links); supplements 511. */
  caltransTunnelAdvisories?: { title: string; url: string; summary?: string; published?: string }[]
  mapMode?: 'interactive' | 'static' | 'none'
  googleMapsKey?: string
  has511Token?: boolean
  error?: string
}

export interface UptimeData {
  up: boolean
  uptime24h: number
  lastCheck: string
  lastOutage: string | null
  error?: string
}

const SLOW_REFRESH_MS = 5 * 60 * 1000
/**
 * Departures are shown as "in N min", computed server-side — on the 5-minute cycle they went up to
 * ~6 minutes stale and listed trains that had already left. The server caches these for 30–60s.
 */
const TRANSIT_REFRESH_MS = 60 * 1000

/**
 * Live drive times are Google lookups that its terms don't let the server cache, so the card asks
 * for them only while the dashboard is on screen: every 15 minutes by day, hourly overnight.
 */
function driveRefreshMs(now: number): number {
  const hour = Number(
    new Date(now).toLocaleString('en-US', {
      timeZone: 'America/Los_Angeles',
      hour: 'numeric',
      hourCycle: 'h23',
    })
  )
  return (hour >= 6 && hour < 22 ? 15 : 60) * 60 * 1000
}

/** Wraps the traffic setter so incident-only responses keep the drive times already on the card. */
const keepDriveTimes =
  (
    set: Dispatch<SetStateAction<TrafficData | null>>
  ): Dispatch<SetStateAction<TrafficData | null>> =>
  (action) =>
    set((prev) => {
      const next = typeof action === 'function' ? action(prev) : action
      if (!next || !prev || 'drivingTime' in next) return next
      return {
        ...next,
        drivingTime: prev.drivingTime,
        reverseDrivingTime: prev.reverseDrivingTime,
      }
    })

const UNREACHABLE = 'Could not reach the dashboard server'

/**
 * Each card fills in as soon as its own endpoint answers, rather than all of them waiting on the
 * slowest (traffic can take 10s+ when 511 is timing out).
 *
 * When there is already something on screen, a failed refresh keeps it: a network error, a non-JSON
 * body (the Vite proxy's error page while the API restarts), or a 5xx (typically one upstream blip).
 * With nothing to keep, the card gets `fallback` — an error it can display — instead of staying on
 * its loading skeleton forever. 4xx bodies are real answers (e.g. an unknown ZIP) and always shown.
 */
async function refresh<T>(
  path: string,
  set: Dispatch<SetStateAction<T | null>>,
  fallback: NoInfer<T>,
  onSuccess: () => void,
  isCurrent: () => boolean = () => true
): Promise<void> {
  try {
    const r = await fetch(`${API_BASE}/${path}`)
    const body = (await r.json()) as T
    if (!isCurrent()) return
    if (r.status >= 500) {
      set((prev) => prev ?? body)
      return
    }
    set(body)
    onSuccess()
  } catch {
    if (isCurrent()) set((prev) => prev ?? fallback)
  }
}

const FALLBACK = {
  weather: { current: null, forecast: [], alerts: [], error: UNREACHABLE } satisfies WeatherData,
  tides: { predictions: [], error: UNREACHABLE } satisfies TideData,
  sun: { sunrise: '', sunset: '', dayLength: '', error: UNREACHABLE } satisfies SunData,
  moon: { phase: null, illumination: null, emoji: '🌙', error: UNREACHABLE } satisfies MoonData,
  ferry: { error: UNREACHABLE } satisfies FerryData,
  bart: { nextTrains: [], advisories: [], error: UNREACHABLE } satisfies BARTData,
  actransit: { panels: [], error: UNREACHABLE } satisfies ActransitCombinedData,
  traffic: {
    drivingTime: null,
    reverseDrivingTime: null,
    bridges: [],
    websterPoseyClosures: [],
    error: UNREACHABLE,
  } satisfies TrafficData,
  uptime: {
    up: false,
    uptime24h: 0,
    lastCheck: '',
    lastOutage: null,
    error: UNREACHABLE,
  } satisfies UptimeData,
}

function App() {
  /** Ticks every minute so the header's "updated Xm ago" text advances between refetches. */
  useNow()
  const [place, setPlace] = useState<string | null>(loadStoredPlace)
  const [settings, setSettings] = useState<HouseholdSettings | null>(null)
  /** The home form: opened from the customize panel, or by itself on a new copy until dismissed. */
  const [editingHome, setEditingHome] = useState(false)
  const [setupDismissed, setSetupDismissed] = useState(false)
  const [destination, setDestination] = useState<TrafficDestination | null>(loadStoredDestination)
  const [weather, setWeather] = useState<WeatherData | null>(null)
  const [tides, setTides] = useState<TideData | null>(null)
  const [sun, setSun] = useState<SunData | null>(null)
  const [moon, setMoon] = useState<MoonData | null>(null)
  const [ferry, setFerry] = useState<FerryData | null>(null)
  const [bart, setBART] = useState<BARTData | null>(null)
  const [actransit, setActransit] = useState<ActransitCombinedData | null>(null)
  const [traffic, setTraffic] = useState<TrafficData | null>(null)
  const [uptime, setUptime] = useState<UptimeData | null>(null)
  const [cardOrder, setCardOrder] = useState<CardId[]>(loadCardOrder)
  /** This device's own choices, and the cards that start hidden until one is made. */
  const [turnedOff, setTurnedOff] = useState(() => loadCardList(HIDDEN_CARDS_STORAGE_KEY))
  const [turnedOn, setTurnedOn] = useState(() => loadCardList(SHOWN_CARDS_STORAGE_KEY))
  const [farCards, setFarCards] = useState(loadFarCards)
  const [customizing, setCustomizing] = useState(false)
  /** The last time any endpoint answered — so it stops advancing if the server goes away. */
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)

  /** After a card's stations, stops or bridges are changed: reload it, and the saved choices. */
  const handleChosen = (card: 'bart' | 'actransit' | 'traffic' | 'ferry') => {
    const markUpdated = () => setLastUpdated(new Date().toISOString())
    void refresh<HouseholdSettings | null>('settings', setSettings, null, () => {})
    if (card === 'bart') {
      setBART(null)
      void refresh('bart', setBART, FALLBACK.bart, markUpdated)
    } else if (card === 'ferry') {
      setFerry(null)
      void refresh('ferry', setFerry, FALLBACK.ferry, markUpdated)
    } else if (card === 'actransit') {
      setActransit(null)
      void refresh('actransit', setActransit, FALLBACK.actransit, markUpdated)
    } else {
      /** Incidents only: the drive times on screen still hold, and looking them up costs money. */
      const query = destination ? `?dest=${destination.lat},${destination.lng}` : ''
      void refresh(`traffic${query}`, keepDriveTimes(setTraffic), FALLBACK.traffic, markUpdated)
    }
  }

  const handleDestinationChange = (next: TrafficDestination | null) => {
    setDestination(next)
    /** Back to loading, as with a weather place change: the old destination's times must not linger. */
    setTraffic(null)
    try {
      if (next) localStorage.setItem(DESTINATION_STORAGE_KEY, JSON.stringify(next))
      else localStorage.removeItem(DESTINATION_STORAGE_KEY)
    } catch {
      /** Storage disabled — the destination still applies for this session. */
    }
  }

  const startsHidden = (id: CardId) => farCards.includes(id) && !hasOwnStops(id)
  const hiddenCards = CARD_IDS.filter(
    (id) => turnedOff.includes(id) || (startsHidden(id) && !turnedOn.includes(id))
  )

  const saveCards = (off: CardId[], on: CardId[]) => {
    setTurnedOff(off)
    setTurnedOn(on)
    saveCardList(HIDDEN_CARDS_STORAGE_KEY, off)
    saveCardList(SHOWN_CARDS_STORAGE_KEY, on)
  }

  const toggleCard = (id: string) => {
    if (!isCardId(id)) return
    const off = turnedOff.filter((c) => c !== id)
    const on = turnedOn.filter((c) => c !== id)
    if (!hiddenCards.includes(id)) saveCards([...off, id], on)
    else saveCards(off, startsHidden(id) ? [...on, id] : on)
  }

  const showAllCards = () => saveCards([], CARD_IDS.filter(startsHidden))

  const resetLayout = () => {
    handleReorder([...CARD_IDS])
    saveCards([], [])
  }

  const handleReorder = (next: string[]) => {
    const order = next.filter(isCardId)
    setCardOrder(order)
    try {
      if (isDefaultOrder(order)) localStorage.removeItem(CARD_ORDER_STORAGE_KEY)
      else localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify(order))
    } catch {
      /** Storage disabled — the order still applies for this session. */
    }
  }

  const handlePlaceChange = (next: string | null) => {
    setPlace(next)
    /**
     * Back to the loading state: the old place's forecast must not linger under the new one, nor be
     * "kept" by refresh() if the new place's first fetch fails.
     */
    setWeather(null)
    try {
      if (next) localStorage.setItem(PLACE_STORAGE_KEY, next)
      else localStorage.removeItem(PLACE_STORAGE_KEY)
    } catch {
      /** Private browsing / storage disabled — the place still works for this session. */
    }
  }

  /**
   * Hidden cards don't load (a hidden AC Transit card would otherwise still spend 511 quota every
   * minute). Keyed on that set, so turning a card back on reloads right away. Weather and traffic
   * have their own effects below.
   */
  const hiddenKey = hiddenCards
    .filter((id) => !SELF_LOADING.includes(id))
    .sort()
    .join()
  useEffect(() => {
    const hidden = new Set(hiddenKey.split(','))
    const shown = (id: CardId) => !hidden.has(id)
    const markUpdated = () => setLastUpdated(new Date().toISOString())
    const loadSlow = () => {
      if (shown('tides')) {
        refresh('tides', setTides, FALLBACK.tides, markUpdated)
        refresh('moon', setMoon, FALLBACK.moon, markUpdated)
        refresh('sun', setSun, FALLBACK.sun, markUpdated)
      }
      if (shown('ferry')) refresh('ferry', setFerry, FALLBACK.ferry, markUpdated)
    }
    const loadTransit = () => {
      if (shown('bart')) refresh('bart', setBART, FALLBACK.bart, markUpdated)
      if (shown('actransit')) refresh('actransit', setActransit, FALLBACK.actransit, markUpdated)
    }
    loadSlow()
    loadTransit()
    const slow = setInterval(loadSlow, SLOW_REFRESH_MS)
    const transit = setInterval(loadTransit, TRANSIT_REFRESH_MS)
    const stopReloadOnReturn = reloadOnReturn(() => {
      loadSlow()
      loadTransit()
    })
    return () => {
      clearInterval(slow)
      clearInterval(transit)
      stopReloadOnReturn()
    }
  }, [hiddenKey])

  /**
   * The header's internet status, which the server checks every minute. It leaves "Updated" alone:
   * that's about what the cards show.
   */
  useEffect(() => {
    const load = () => refresh('uptime', setUptime, FALLBACK.uptime, () => {})
    load()
    const id = setInterval(load, TRANSIT_REFRESH_MS)
    const stopReloadOnReturn = reloadOnReturn(load)
    return () => {
      clearInterval(id)
      stopReloadOnReturn()
    }
  }, [])

  /** Re-read now and then, so a home changed on another device shows here too. */
  useEffect(() => {
    let current = true
    const load = async () => {
      try {
        const r = await fetch(`${API_BASE}/settings`)
        if (!r.ok) return
        const next = (await r.json()) as HouseholdSettings
        if (!current) return
        setSettings(next)
        rememberFarCards(next.farCards)
        /** The same list keeps its identity, so nothing reloads over it. */
        setFarCards((prev) => (prev.join() === next.farCards.join() ? prev : next.farCards))
      } catch {
        /** Server away: the cards say so, and the next round tries again. */
      }
    }
    void load()
    const id = setInterval(load, SLOW_REFRESH_MS)
    const stopReloadOnReturn = reloadOnReturn(() => void load())
    return () => {
      current = false
      clearInterval(id)
      stopReloadOnReturn()
    }
  }, [])

  /** `/#card-bart` and notification taps scroll to that card. */
  useEffect(() => watchCardLinks(), [])

  /** Keyed on the destination so changing it refetches only traffic, like the weather place. */
  const destParam = destination ? `${destination.lat},${destination.lng}` : ''
  const trafficHidden = hiddenCards.includes('traffic')
  useEffect(() => {
    if (trafficHidden) return
    let current = true
    /** When drive times were last asked for; null until this destination's first load. */
    let driveAt: number | null = null
    const setKeepingDrive = keepDriveTimes(setTraffic)
    const load = () => {
      const now = Date.now()
      const drive = driveAt === null || (!document.hidden && now - driveAt >= driveRefreshMs(now))
      if (drive) driveAt = now
      const params = new URLSearchParams()
      if (destParam) params.set('dest', destParam)
      if (drive) params.set('drive', '1')
      const query = params.toString()
      return refresh(
        query ? `traffic?${query}` : 'traffic',
        setKeepingDrive,
        FALLBACK.traffic,
        () => setLastUpdated(new Date().toISOString()),
        () => current
      )
    }
    load()
    const id = setInterval(load, SLOW_REFRESH_MS)
    const stopReloadOnReturn = reloadOnReturn(load)
    return () => {
      current = false
      clearInterval(id)
      stopReloadOnReturn()
    }
  }, [destParam, trafficHidden])

  /** Separate so a place change refetches only weather, not every other route. */
  const weatherHidden = hiddenCards.includes('weather')
  useEffect(() => {
    if (weatherHidden) return
    /** A response for a place the user has since changed away from must not overwrite the new one. */
    let current = true
    const load = () =>
      refresh(
        place ? `weather?location=${encodeURIComponent(place)}` : 'weather',
        setWeather,
        FALLBACK.weather,
        () => setLastUpdated(new Date().toISOString()),
        () => current
      )
    load()
    const id = setInterval(load, SLOW_REFRESH_MS)
    const stopReloadOnReturn = reloadOnReturn(load)
    return () => {
      current = false
      clearInterval(id)
      stopReloadOnReturn()
    }
  }, [place, weatherHidden])

  const visibleOrder = cardOrder.filter((id) => !hiddenCards.includes(id))

  return (
    <div className="safe-area-pad [--safe-pad:1.5rem] min-h-screen bg-slate-900 text-slate-100">
      <header className="mb-8">
        {/** Sized to the screen on a phone, so the name stays on one line. */}
        <h1 className="whitespace-nowrap text-[length:min(1.875rem,6vw)] font-bold leading-tight text-sky-400">
          Bay Area Transit Dashboard
        </h1>
        {/** The household's home; a card showing somewhere else on this device says so itself. */}
        <p className="text-slate-400 mt-1">
          Weather, transit & traffic{settings && ` for ${settings.home.town}`}
        </p>
        <div className="mt-1 flex items-center gap-x-3 text-xs text-slate-500">
          <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
            {lastUpdated && <p>Updated {formatTimeAgo(lastUpdated)}</p>}
            {uptime && <InternetStatus uptime={uptime} />}
          </div>
          {/** Notification and layout controls sit at the right edge, apart from the status text. */}
          <div className="ml-auto flex items-center gap-x-2">
            <NotificationToggle />
            <IconButton
              icon="⚙️"
              label={
                hiddenCards.length > 0
                  ? `Customize cards (${hiddenCards.length} hidden)`
                  : 'Customize cards'
              }
              badge={hiddenCards.length}
              expanded={customizing}
              onClick={() => setCustomizing((v) => !v)}
            />
            {(!isDefaultOrder(cardOrder) || turnedOff.length > 0 || turnedOn.length > 0) && (
              <IconButton icon="↩️" label="Reset card layout" onClick={resetLayout} />
            )}
          </div>
        </div>
      </header>

      {customizing && (
        <CardCustomizer
          cards={cardOrder.map((id) => ({ id, ...CARD_LABELS[id] }))}
          hidden={hiddenCards}
          onToggle={toggleCard}
          farAway={hiddenCards
            .filter((id) => !turnedOff.includes(id))
            .map((id) => CARD_LABELS[id].label)}
          onShowAll={showAllCards}
          onDone={() => setCustomizing(false)}
          home={settings?.home.label}
          onEditHome={() => setEditingHome(true)}
        />
      )}

      {settings && (editingHome || (!settings.saved && !setupDismissed)) && (
        <HomeSetup
          settings={settings}
          onClose={() => {
            setEditingHome(false)
            setSetupDismissed(true)
          }}
        />
      )}

      {visibleOrder.length === 0 && (
        <p className="text-slate-500">
          All cards are hidden. Use <span className="text-slate-300">⚙️ Customize cards</span> to
          bring some back.
        </p>
      )}

      <SortableCardGrid
        className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        order={visibleOrder}
        onReorder={(next) =>
          handleReorder(mergeVisibleOrder(cardOrder, next.filter(isCardId), hiddenCards))
        }
        cards={
          {
            weather: (
              <WeatherCard
                data={weather}
                place={place}
                defaultPlace={settings?.home.weatherPlace}
                onPlaceChange={handlePlaceChange}
              />
            ),
            tides: <SkyTidesCard tides={tides} moon={moon} sun={sun} />,
            ferry: <FerryCard data={ferry} onChosen={() => handleChosen('ferry')} />,
            bart: <BARTCard data={bart} onChosen={() => handleChosen('bart')} />,
            actransit: (
              <ActransitCard
                data={actransit}
                chosen={settings?.buses}
                onChosen={() => handleChosen('actransit')}
              />
            ),
            traffic: (
              <TrafficCard
                data={traffic}
                destination={destination}
                onDestinationChange={handleDestinationChange}
                onRoadsChosen={() => handleChosen('traffic')}
              />
            ),
            transit: (
              <TransitCard
                agencies={LOCAL_TRANSIT}
                title={CARD_LABELS.transit.label}
                icon={CARD_LABELS.transit.icon}
                storageKey={STOPS_STORAGE_KEY.transit}
                example="Mission & 16th, or San Rafael"
              />
            ),
            caltrain: (
              <TransitCard
                agencies="CT"
                title="Caltrain"
                icon="🚆"
                storageKey={STOPS_STORAGE_KEY.caltrain}
                example="Palo Alto"
              />
            ),
          } satisfies Record<CardId, ReactNode>
        }
      />

      <CardJump cards={visibleOrder.map((id) => ({ id, ...CARD_LABELS[id] }))} />
    </div>
  )
}

export default App
