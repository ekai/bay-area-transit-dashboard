/**
 * Web Push from the browser side: registering the service worker, subscribing this device, and
 * keeping the server's list in step. iOS only offers push to the Home Screen app over HTTPS.
 */

export type PushStatus =
  | 'unsupported'
  /** iPhone/iPad Safari tab: push needs the app added to the Home Screen first. */
  | 'needs-install'
  | 'denied'
  | 'off'
  | 'on'

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

export function pushSupported(): boolean {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function registerServiceWorker(): void {
  if (!pushSupported()) return
  navigator.serviceWorker.register('/sw.js').catch(() => {
    /** No worker, no push; the dashboard itself is unaffected. */
  })
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(`/api/push/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready
  return reg.pushManager.getSubscription()
}

export async function getPushStatus(): Promise<PushStatus> {
  if (!pushSupported()) return isIos() && !isStandalone() ? 'needs-install' : 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const sub = await currentSubscription()
  if (!sub) return 'off'
  /** The server drops subscriptions the push service rejects; re-check rather than assume. */
  try {
    const r = await post('status', { endpoint: sub.endpoint })
    const { subscribed } = (await r.json()) as { subscribed?: boolean }
    return subscribed ? 'on' : 'off'
  } catch {
    return 'on'
  }
}

/** base64url → bytes, the form pushManager.subscribe wants the VAPID key in. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/** Must run from a tap: iOS only shows the permission prompt in response to a user gesture. */
export async function enablePush(): Promise<PushStatus> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const keyRes = await fetch('/api/push/key')
  if (!keyRes.ok) throw new Error('Notifications aren’t set up on the server')
  const { publicKey } = (await keyRes.json()) as { publicKey: string }
  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }))
  const r = await post('subscribe', { subscription: sub.toJSON() })
  if (!r.ok) throw new Error('The server didn’t accept this device')
  return 'on'
}

/** Set once a test notification has arrived on this device; the test button then retires. */
const TEST_DONE_KEY = 'pushTestDone'

export function testPushDone(): boolean {
  try {
    return localStorage.getItem(TEST_DONE_KEY) === '1'
  } catch {
    return false
  }
}

function setTestPushDone(done: boolean): void {
  try {
    if (done) localStorage.setItem(TEST_DONE_KEY, '1')
    else localStorage.removeItem(TEST_DONE_KEY)
  } catch {
    /** Storage disabled: the button just stays. */
  }
}

/**
 * Calls `onDone` when the service worker reports showing the test notification — proof the whole
 * path works, not just that the server sent it. Returns an unsubscribe function.
 */
export function watchForTestPush(onDone: () => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined
  const onMessage = (e: MessageEvent) => {
    const msg = e.data as { type?: string; tag?: string } | null
    if (msg?.type !== 'push-shown' || msg.tag !== 'test') return
    setTestPushDone(true)
    onDone()
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}

/** Turning off forgets the test, so turning on again offers it again. */
export async function disablePush(): Promise<PushStatus> {
  setTestPushDone(false)
  const sub = await currentSubscription()
  if (sub) {
    await post('unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined)
    await sub.unsubscribe()
  }
  return 'off'
}

export async function sendTestPush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) throw new Error('This device isn’t subscribed')
  const r = await post('test', { endpoint: sub.endpoint })
  if (!r.ok) {
    const { error } = (await r.json().catch(() => ({}))) as { error?: string }
    throw new Error(error ?? 'Test notification failed')
  }
}
