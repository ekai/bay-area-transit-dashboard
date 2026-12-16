import { promises as fs } from 'fs'
import path from 'path'
import webpush, { type PushSubscription, type VapidKeys } from 'web-push'

/**
 * Web Push for the Home Screen app: the devices that turned notifications on, and sending to them.
 * State lives in data/push.json (gitignored): subscriptions plus the alert watcher's "seen" record.
 * The server's own keys are in .env, or in data/vapid.json when it made them itself.
 */

export interface StoredSubscription extends PushSubscription {
  addedAt: number
}

export interface PushState {
  subscriptions: StoredSubscription[]
  /** Alert id → last time the watcher saw it (epoch ms). */
  seen: Record<string, number>
  /** False until the watcher has recorded what's current, so turning push on doesn't blast it. */
  seeded: boolean
}

export interface PushMessage {
  title: string
  body: string
  /** Notifications with the same tag replace each other on the device. */
  tag?: string
  url?: string
}

const DATA_FILE = path.join(process.cwd(), 'data', 'push.json')
const MAX_SUBSCRIPTIONS = 20
/** A push that waits longer than this for an offline phone is old news. */
const TTL_SECONDS = 6 * 60 * 60

/**
 * Only real push services. The endpoint is a URL the server will POST to, so accepting any URL
 * would let anyone on the network aim the server at arbitrary hosts.
 */
const PUSH_HOSTS = [
  /(^|\.)push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
]

export function isValidSubscription(raw: unknown): raw is PushSubscription {
  const s = raw as Partial<PushSubscription> | null
  if (!s || typeof s.endpoint !== 'string' || typeof s.keys !== 'object' || !s.keys) return false
  if (typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string') return false
  try {
    const url = new URL(s.endpoint)
    return url.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(url.hostname))
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- keys

const KEYS_FILE = path.join(process.cwd(), 'data', 'vapid.json')
/** Who push services should contact, until a device subscribes over HTTPS and shows the address. */
const PLACEHOLDER_SUBJECT = 'mailto:nobody@example.com'

interface Vapid extends VapidKeys {
  subject: string
}

let vapid: Vapid | null = null
/** True when `vapid` came from KEYS_FILE, so its subject can be filled in. */
let ownKeys = false

export const pushConfigured = () => vapid !== null
export const vapidPublicKey = () => vapid?.publicKey ?? ''

async function saveKeys(keys: Vapid): Promise<void> {
  await fs.mkdir(path.dirname(KEYS_FILE), { recursive: true })
  const tmp = `${KEYS_FILE}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 })
  await fs.rename(tmp, KEYS_FILE)
}

/** null when there's no file; throws when there is one that can't be used, rather than replace it. */
async function readKeys(): Promise<Vapid | null> {
  let text: string
  try {
    text = await fs.readFile(KEYS_FILE, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  const raw = JSON.parse(text) as Partial<Vapid>
  if (!raw.publicKey || !raw.privateKey) throw new Error('data/vapid.json has no key pair')
  return {
    publicKey: raw.publicKey,
    privateKey: raw.privateKey,
    subject: raw.subject ?? PLACEHOLDER_SUBJECT,
  }
}

/**
 * Finds the VAPID keys that identify this server to push services, making a pair the first time.
 * A device's subscription only works with the keys it was made with, so a new pair is never made
 * while .env has any of the settings or any device is subscribed: lost keys must be put back.
 */
export async function setUpPush(): Promise<void> {
  const env = {
    publicKey: process.env.VAPID_PUBLIC_KEY?.trim(),
    privateKey: process.env.VAPID_PRIVATE_KEY?.trim(),
    subject: process.env.VAPID_SUBJECT?.trim(),
  }
  const { publicKey, privateKey, subject } = env
  try {
    if (publicKey && privateKey && subject) {
      use({ publicKey, privateKey, subject })
      return
    }
    if (publicKey || privateKey || subject) {
      throw new Error('set all of VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, or none')
    }
    let keys = await readKeys()
    if (!keys) {
      const { subscriptions } = await loadState()
      if (subscriptions.length > 0) {
        throw new Error('devices are subscribed but their VAPID keys are missing; restore them')
      }
      keys = { ...webpush.generateVAPIDKeys(), subject: PLACEHOLDER_SUBJECT }
      await saveKeys(keys)
      console.log('[push] made a key pair in data/vapid.json')
    }
    use(keys)
    ownKeys = true
  } catch (err) {
    console.error('[push] notifications are off:', err instanceof Error ? err.message : err)
  }
}

function use(keys: Vapid): void {
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey)
  vapid = keys
}

/** With keys made here, the contact address is the dashboard's own, as the subscriber's browser has it. */
export async function noteDashboardAddress(origin: string | undefined): Promise<void> {
  if (!ownKeys || !vapid || vapid.subject !== PLACEHOLDER_SUBJECT || !origin) return
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.hostname === 'localhost') return
    const keys = { ...vapid, subject: url.origin }
    use(keys)
    await saveKeys(keys)
  } catch (err) {
    console.log('[push] contact address not saved:', err instanceof Error ? err.message : err)
  }
}

// ---------------------------------------------------------------- state file

let cache: PushState | null = null
/** Writes are chained so two quick changes can't interleave and lose one. */
let writing: Promise<void> = Promise.resolve()

export async function loadState(): Promise<PushState> {
  if (cache) return cache
  try {
    const raw = JSON.parse(await fs.readFile(DATA_FILE, 'utf8')) as Partial<PushState>
    cache = {
      subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
      seen: raw.seen && typeof raw.seen === 'object' ? raw.seen : {},
      seeded: raw.seeded === true,
    }
  } catch {
    cache = { subscriptions: [], seen: {}, seeded: false }
  }
  return cache
}

export function saveState(state: PushState): Promise<void> {
  cache = state
  const json = JSON.stringify(state, null, 1)
  writing = writing.then(async () => {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true })
    /** Write-then-rename, so a crash mid-write can't leave a truncated file. */
    const tmp = `${DATA_FILE}.tmp`
    await fs.writeFile(tmp, json)
    await fs.rename(tmp, DATA_FILE)
  })
  return writing
}

export async function addSubscription(sub: PushSubscription): Promise<void> {
  const state = await loadState()
  const others = state.subscriptions.filter((s) => s.endpoint !== sub.endpoint)
  const next = [...others, { endpoint: sub.endpoint, keys: sub.keys, addedAt: Date.now() }]
  /** Oldest out first; a family's worth of devices fits easily. */
  state.subscriptions = next.slice(-MAX_SUBSCRIPTIONS)
  await saveState(state)
}

export async function removeSubscription(endpoint: string): Promise<boolean> {
  const state = await loadState()
  const before = state.subscriptions.length
  state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== endpoint)
  if (state.subscriptions.length === before) return false
  /** Nobody left: the watcher's record would go stale, so it re-seeds when someone subscribes. */
  if (state.subscriptions.length === 0) state.seeded = false
  await saveState(state)
  return true
}

// ---------------------------------------------------------------- sending

/** Endpoint URLs embed a per-device token; log only the push service's host. */
const hostOf = (endpoint: string) => {
  try {
    return new URL(endpoint).hostname
  } catch {
    return 'invalid endpoint'
  }
}

/**
 * Sends to the given subscriptions (default: all). A 404/410 means the device unsubscribed or the
 * app was removed, so that subscription is dropped. Returns how many sends succeeded.
 */
export async function sendPush(
  message: PushMessage,
  only?: (s: StoredSubscription) => boolean
): Promise<number> {
  if (!pushConfigured()) return 0
  const state = await loadState()
  const targets = state.subscriptions.filter(only ?? (() => true))
  const gone: string[] = []
  let sent = 0
  await Promise.all(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, JSON.stringify(message), {
          TTL: TTL_SECONDS,
          urgency: 'normal',
        })
        sent++
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) gone.push(sub.endpoint)
        else console.log(`[push] send to ${hostOf(sub.endpoint)} failed:`, status ?? err)
      }
    })
  )
  for (const endpoint of gone) await removeSubscription(endpoint)
  return sent
}
