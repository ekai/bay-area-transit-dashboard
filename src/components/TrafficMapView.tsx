import { useEffect, useRef, useState } from 'react'

interface Props {
  apiKey: string
  home: { lat: number; lng: number }
  /** The commute's far end; home is always the other. */
  destination: { lat: number; lng: number }
  reverse: boolean
  onLoad?: () => void
}

declare global {
  interface Window {
    google?: typeof google
    __trafficMapInit?: () => void
  }
}

export default function TrafficMapView({ apiKey, home, destination, reverse, onLoad }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)

  /**
   * Held in a ref so a parent re-creating this callback does not re-run the effect and rebuild the
   * map, while still avoiding a stale closure.
   */
  /** Primitives, so a new-but-equal object doesn't rebuild the map. */
  const homeLat = home.lat
  const homeLng = home.lng
  const destLat = destination.lat
  const destLng = destination.lng

  const onLoadRef = useRef(onLoad)
  useEffect(() => {
    onLoadRef.current = onLoad
  }, [onLoad])

  useEffect(() => {
    if (!apiKey || !containerRef.current) return

    const near = { lat: homeLat, lng: homeLng }
    const far = { lat: destLat, lng: destLng }
    const origin = reverse ? far : near
    const dest = reverse ? near : far

    const initMap = () => {
      if (!containerRef.current || !window.google) return
      try {
        const map = new window.google.maps.Map(containerRef.current, {
          /** Only until the route loads, which reframes the map on itself. */
          center: { lat: (near.lat + far.lat) / 2, lng: (near.lng + far.lng) / 2 },
          zoom: 11,
          disableDefaultUI: true,
          zoomControl: true,
          styles: [
            { elementType: 'labels', stylers: [{ visibility: 'simplified' }] },
            { featureType: 'poi', stylers: [{ visibility: 'off' }] },
          ],
        })

        const trafficLayer = new window.google.maps.TrafficLayer()
        trafficLayer.setMap(map)

        const directionsService = new window.google.maps.DirectionsService()
        const directionsRenderer = new window.google.maps.DirectionsRenderer({
          map,
          suppressMarkers: false,
        })

        directionsService.route(
          {
            origin: new window.google.maps.LatLng(origin.lat, origin.lng),
            destination: new window.google.maps.LatLng(dest.lat, dest.lng),
            travelMode: window.google.maps.TravelMode.DRIVING,
            drivingOptions: {
              departureTime: new Date(),
              trafficModel: window.google.maps.TrafficModel.BEST_GUESS,
            },
          },
          (result, status) => {
            if (status === window.google.maps.DirectionsStatus.OK && result) {
              directionsRenderer.setDirections(result)
            } else {
              setError('Could not load route')
            }
            onLoadRef.current?.()
          }
        )
      } catch {
        setError('Map failed to load')
        onLoadRef.current?.()
      }
    }

    if (window.google?.maps) {
      initMap()
      return
    }

    const existing = document.querySelector('script[src*="maps.googleapis.com"]')
    if (existing) {
      const checkReady = () => {
        if (window.google?.maps) {
          initMap()
        } else {
          setTimeout(checkReady, 100)
        }
      }
      checkReady()
      return
    }

    const script = document.createElement('script')
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}`
    script.async = true
    script.defer = true
    script.onload = initMap
    script.onerror = () => {
      setError('Failed to load maps')
      onLoadRef.current?.()
    }
    document.head.appendChild(script)

    return () => {
      script.remove()
    }
  }, [apiKey, reverse, homeLat, homeLng, destLat, destLng])

  if (error) {
    return (
      <div className="w-full h-40 flex items-center justify-center bg-slate-800 rounded-lg text-slate-400 text-sm">
        {error}
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="w-full h-40 rounded-lg overflow-hidden bg-slate-800"
      style={{ minHeight: 160 }}
    />
  )
}
