/** Where this device is, as far as the browser will say. */
export type DeviceSpot =
  | { kind: 'locating' }
  | { kind: 'found'; lat: number; lng: number }
  | { kind: 'unavailable'; reason: string }

/**
 * Asks the browser for this device's position — it prompts the first time. Coarse is plenty for
 * telling which town it's in, and a recent fix is reused rather than waking the GPS.
 */
export function locateDevice(onResult: (spot: DeviceSpot) => void): void {
  if (!window.isSecureContext || !('geolocation' in navigator)) {
    onResult({ kind: 'unavailable', reason: 'this browser can’t share its location here' })
    return
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => onResult({ kind: 'found', lat: pos.coords.latitude, lng: pos.coords.longitude }),
    (err) =>
      onResult({
        kind: 'unavailable',
        reason:
          err.code === err.PERMISSION_DENIED
            ? 'location permission is off'
            : 'the location couldn’t be found',
      }),
    { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 15_000 }
  )
}
