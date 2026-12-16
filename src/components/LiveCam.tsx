import { useEffect, useRef, useState } from 'react'
import TubeCams from './TubeCams'

/**
 * The Traffic card's live camera, switchable between the Bay Bridge, the Golden Gate Bridge, and
 * Caltrans's Webster/Posey tube cameras. The choice is saved per device.
 */

type CamId = 'bay' | 'ggb' | 'tubes'

const STORAGE_KEY = 'trafficCam'

/** ABC7's 24/7 Bay Bridge stream. */
const BAY_YOUTUBE_ID = 'CXYr04BWvmc'

/**
 * The Golden Gate National Parks Conservancy's Crissy Beach camera, which faces the bridge. Its
 * page is a fixed 764×577 panel with the 640×480 video at (90, 33) inside camera controls; the
 * card shows just the video, cropped and scaled to fit. It's a pan/tilt/zoom camera shared by
 * everyone who views it, so the embed doesn't take clicks (a stray tap could swing it for
 * everyone); the controls are a link away, to bring it back to the bridge if someone panned off.
 */
const GGB = {
  src: 'https://parksconservancy.siteproxy.net/Crissy%20Beach/ctl.html',
  page: { w: 764, h: 577 },
  video: { x: 90, y: 33, w: 640, h: 480 },
}

const CAMS: Record<CamId, { label: string; credit: string; link: string }> = {
  bay: {
    label: 'Bay Bridge',
    credit: 'ABC7 News 24/7 stream',
    link: `https://www.youtube.com/watch?v=${BAY_YOUTUBE_ID}`,
  },
  ggb: {
    label: 'Golden Gate',
    credit: 'Crissy Field cam · Golden Gate National Parks Conservancy (camera controls)',
    link: 'https://www.parksconservancy.org/parks/golden-gate-bridge-live-webcams',
  },
  tubes: {
    label: 'Tubes',
    credit: 'Caltrans SR-260 cameras · QuickMap',
    link: 'https://quickmap.dot.ca.gov/',
  },
}

function loadCam(): CamId {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'bay' || v === 'ggb' || v === 'tubes') return v
  } catch {
    /** Storage disabled: the default. */
  }
  return 'bay'
}

/** The Crissy Beach video, cropped out of its control panel and scaled to the card's width. */
function GoldenGateCam() {
  const boxRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const observer = new ResizeObserver(([entry]) =>
      setScale(entry.contentRect.width / GGB.video.w)
    )
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={boxRef}
      className="relative w-full overflow-hidden rounded-lg bg-slate-900"
      style={{ aspectRatio: `${GGB.video.w} / ${GGB.video.h}` }}
    >
      {scale > 0 && (
        <iframe
          src={GGB.src}
          title="Golden Gate Bridge live camera"
          scrolling="no"
          className="pointer-events-none absolute left-0 top-0 border-0"
          style={{
            width: GGB.page.w,
            height: GGB.page.h,
            transformOrigin: '0 0',
            transform: `translate(${-GGB.video.x * scale}px, ${-GGB.video.y * scale}px) scale(${scale})`,
          }}
        />
      )}
    </div>
  )
}

/** `tubes`: whether the tubes are watched; undefined until the traffic data says. */
export default function LiveCam({ tubes }: { tubes: boolean | undefined }) {
  const [chosen, setCam] = useState<CamId>(loadCam)
  const cam = chosen === 'tubes' && tubes === false ? 'bay' : chosen
  const cams = (Object.keys(CAMS) as CamId[]).filter((id) => id !== 'tubes' || tubes || cam === id)

  const choose = (next: CamId) => {
    setCam(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /** Storage disabled — the choice still applies for this session. */
    }
  }

  return (
    <div className="space-y-2">
      {/** Wraps the switch onto its own row when three options don't fit beside the label. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="whitespace-nowrap text-sm text-slate-400">📹 Live cam</p>
        <div
          role="radiogroup"
          aria-label="Camera"
          className="flex rounded-md bg-slate-900/70 p-0.5"
        >
          {cams.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={cam === id}
              onClick={() => choose(id)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                cam === id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {CAMS[id].label}
            </button>
          ))}
        </div>
      </div>
      {cam === 'bay' ? (
        <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-slate-900">
          <iframe
            src={`https://www.youtube.com/embed/${BAY_YOUTUBE_ID}?autoplay=0`}
            title="Bay Bridge live camera"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
          />
        </div>
      ) : cam === 'ggb' ? (
        <GoldenGateCam />
      ) : (
        <TubeCams />
      )}
      <p className="text-slate-500 text-xs">
        <a
          href={CAMS[cam].link}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 hover:underline"
        >
          {CAMS[cam].credit}
        </a>
      </p>
    </div>
  )
}
