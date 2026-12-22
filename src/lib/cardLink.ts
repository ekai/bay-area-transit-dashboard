/**
 * Links straight to a card: `/#card-bart`. Alert notifications carry these, so tapping one lands on
 * the card that shows the alert — whether that opens the app fresh or brings a running one forward
 * (the service worker then passes the link along as a message).
 */

const PREFIX = '#card-'

export const cardElementId = (id: string) => `card-${id}`

function cardFromHash(hash: string): string | null {
  if (!hash.startsWith(PREFIX)) return null
  const id = decodeURIComponent(hash.slice(PREFIX.length))
  /** Notifications from before AC Transit joined Buses & Light Rail. */
  return (id === 'actransit' ? 'transit' : id) || null
}

/** Cards above can still be loading and changing height; keep the target in place this long. */
const SETTLE_MS = 6000
const CHECK_MS = 200
/** The reader taking over ends the reveal. */
const USER_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/**
 * Scrolls the card to the top and flashes it. While the page settles it scrolls back whenever the
 * card drifts, until the reader scrolls or taps for themselves.
 */
function revealCard(id: string): () => void {
  const started = Date.now()
  let flashed = false
  const stop = () => {
    clearInterval(timer)
    for (const e of USER_EVENTS) window.removeEventListener(e, finish)
  }
  const finish = () => {
    stop()
    /** The link has done its job; a reload shouldn't jump again. */
    if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  }
  const check = () => {
    if (Date.now() - started > SETTLE_MS) return finish()
    const el = document.getElementById(cardElementId(id))
    /** Not rendered yet, or hidden on this device. */
    if (!el) return
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
    if (Math.abs(el.getBoundingClientRect().top - margin) > 2) el.scrollIntoView({ block: 'start' })
    if (!flashed) {
      flashed = true
      ;(el.firstElementChild as HTMLElement | null)?.animate(
        [
          { boxShadow: '0 0 0 3px rgb(56 189 248 / 0.9)' },
          { boxShadow: '0 0 0 3px rgb(56 189 248 / 0)' },
        ],
        { duration: 2500, easing: 'ease-in' }
      )
    }
  }
  const timer = setInterval(check, CHECK_MS)
  for (const e of USER_EVENTS) window.addEventListener(e, finish, { passive: true })
  check()
  /** Stopping early (unmount) leaves the link, so a remount still follows it. */
  return stop
}

let stopReveal: (() => void) | undefined

/** Jumps to a card; a later jump replaces one still settling. */
export function goToCard(id: string): void {
  stopReveal?.()
  stopReveal = revealCard(id)
}

export function goToTop(): void {
  stopReveal?.()
  window.scrollTo({ top: 0 })
}

/** Follows card links in the address bar and from notification taps. Returns a cleanup function. */
export function watchCardLinks(): () => void {
  const follow = (hash: string) => {
    const id = cardFromHash(hash)
    if (id) goToCard(id)
  }
  const onHash = () => follow(location.hash)
  const onMessage = (e: MessageEvent) => {
    const msg = e.data as { type?: string; url?: string } | null
    if (msg?.type === 'open-url' && typeof msg.url === 'string') {
      follow(new URL(msg.url, location.href).hash)
    }
  }
  follow(location.hash)
  window.addEventListener('hashchange', onHash)
  navigator.serviceWorker?.addEventListener('message', onMessage)
  return () => {
    stopReveal?.()
    window.removeEventListener('hashchange', onHash)
    navigator.serviceWorker?.removeEventListener('message', onMessage)
  }
}
