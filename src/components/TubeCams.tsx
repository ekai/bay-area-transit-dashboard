import { useEffect, useRef, useState } from 'react'

/**
 * Caltrans's two SR-260 cameras at the Webster and Posey tubes, side by side. Each plays its live
 * HLS stream (320×240), falling back to the still image Caltrans refreshes every few minutes when
 * the stream is down — the Webster camera goes "Temporarily Unavailable" at times.
 *
 * Safari (every iPhone browser) plays HLS natively; elsewhere hls.js is loaded on demand, so it's
 * only downloaded once someone picks this view.
 */

interface TubeCam {
  label: string
  stream: string
  image: string
}

const CAMS: TubeCam[] = [
  {
    label: 'Webster · to Oakland',
    stream: 'https://wzmedia.dot.ca.gov/D4/W260_WEBSTER_ST_TUNNEL_ENTRANCE.stream/playlist.m3u8',
    image:
      'https://cwwp2.dot.ca.gov/data/d4/cctv/image/tva01sr260webstersttunnelentrance/tva01sr260webstersttunnelentrance.jpg',
  },
  {
    label: 'Posey · to Alameda',
    stream: 'https://wzmedia.dot.ca.gov/D4/E260_POSEY_TUBE_TUNNEL_ENTRANCE.stream/playlist.m3u8',
    image:
      'https://cwwp2.dot.ca.gov/data/d4/cctv/image/tva02sr260poseytubetunnelentrance/tva02sr260poseytubetunnelentrance.jpg',
  },
]

/** Caltrans updates the stills every 5 minutes; reload a little more often than that. */
const IMAGE_REFRESH_MS = 2 * 60 * 1000

function Camera({ cam }: { cam: TubeCam }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  /** The LIVE badge waits for real frames, not just a black box while the stream connects. */
  const [playing, setPlaying] = useState(false)
  const [imageAt, setImageAt] = useState(() => Date.now())

  /** Live video: native HLS where the browser has it, else hls.js; any fatal error → still image. */
  useEffect(() => {
    const video = videoRef.current
    if (!video || failed) return
    let destroy: (() => void) | undefined
    let cancelled = false
    const fail = () => !cancelled && setFailed(true)

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = cam.stream
      video.addEventListener('error', fail)
      destroy = () => video.removeEventListener('error', fail)
    } else {
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled) return
        if (!Hls.isSupported()) return fail()
        const hls = new Hls({ lowLatencyMode: false })
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) fail()
        })
        hls.loadSource(cam.stream)
        hls.attachMedia(video)
        destroy = () => hls.destroy()
      }, fail)
    }

    /** No point streaming video nobody is looking at. */
    const onVisibility = () => {
      if (document.hidden) video.pause()
      else void video.play().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisibility)
    /**
     * Pause only. Clearing the source here (removeAttribute + load) queues an asynchronous "error"
     * event that the next run of this effect — React re-runs effects in development — caught as a
     * failure, dropping a working stream to its still image. Unmounting stops the download anyway.
     */
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      destroy?.()
      video.pause()
    }
  }, [cam.stream, failed])

  /** Fresh still images while showing the fallback. */
  useEffect(() => {
    if (!failed) return
    const timer = setInterval(() => setImageAt(Date.now()), IMAGE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [failed])

  return (
    <figure className="min-w-0">
      <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-900">
        {failed ? (
          <img
            src={`${cam.image}?t=${imageAt}`}
            alt={`Caltrans camera: ${cam.label}`}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <video
            ref={videoRef}
            muted
            autoPlay
            playsInline
            onPlaying={() => setPlaying(true)}
            aria-label={`Live Caltrans camera: ${cam.label}`}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {!failed && playing && (
          <span className="absolute left-1.5 top-1.5 rounded bg-red-600/90 px-1 text-[10px] font-bold text-white">
            LIVE
          </span>
        )}
      </div>
      <figcaption className="mt-1 text-[11px] leading-tight text-slate-400">
        {cam.label}
        {failed && <span className="text-slate-500"> · still</span>}
      </figcaption>
    </figure>
  )
}

export default function TubeCams() {
  return (
    <div className="grid grid-cols-2 gap-2">
      {CAMS.map((cam) => (
        <Camera key={cam.stream} cam={cam} />
      ))}
    </div>
  )
}
