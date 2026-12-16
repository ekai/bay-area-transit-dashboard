/** Short hops between tabs don't need a reload; server caches would mostly answer anyway. */
const MIN_HIDDEN_BEFORE_RELOAD_MS = 30 * 1000

/**
 * Mobile browsers throttle or freeze a background tab's timers, so coming back to the dashboard
 * showed whatever it last had — up to hours old — until the next interval happened to fire.
 * Calls `load` when the page is shown again after being hidden a while. Returns a cleanup.
 */
export function reloadOnReturn(load: () => void): () => void {
  let hiddenAt: number | null = document.hidden ? Date.now() : null
  const onChange = () => {
    if (document.hidden) {
      hiddenAt = Date.now()
      return
    }
    if (hiddenAt !== null && Date.now() - hiddenAt >= MIN_HIDDEN_BEFORE_RELOAD_MS) load()
    hiddenAt = null
  }
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}
