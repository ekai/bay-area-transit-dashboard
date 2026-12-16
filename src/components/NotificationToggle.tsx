import { useEffect, useState } from 'react'
import IconButton from './IconButton'
import {
  disablePush,
  enablePush,
  getPushStatus,
  isIos,
  sendTestPush,
  testPushDone,
  watchForTestPush,
  type PushStatus,
} from '../lib/push'

/**
 * Header control for alert notifications: an emoji button whose tooltip says what it does. Shown
 * only where push can work (the Home Screen app over HTTPS); in an iPhone Safari tab it explains how
 * to get there instead. Touch screens can't hover, so tapping a button that can't act shows its
 * explanation as a note.
 */
export default function NotificationToggle() {
  const [status, setStatus] = useState<PushStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [testDone, setTestDone] = useState(testPushDone)

  useEffect(() => {
    let live = true
    getPushStatus()
      .then((s) => live && setStatus(s))
      .catch(() => live && setStatus('unsupported'))
    return () => {
      live = false
    }
  }, [])

  /** Once the test notification shows up, the 🧪 button has done its job. */
  useEffect(() => {
    if (status !== 'on' || testDone) return
    return watchForTestPush(() => {
      setTestDone(true)
      setNote(null)
    })
  }, [status, testDone])

  const run = async (action: () => Promise<PushStatus | void>, done?: string) => {
    setBusy(true)
    setNote(null)
    try {
      const next = await action()
      if (next) setStatus(next)
      if (done) setNote(done)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  if (!status || status === 'unsupported') return null

  /** Why this device can't get notifications yet, when it can't. */
  const blocked =
    status === 'needs-install'
      ? 'Add to Home Screen for alert notifications'
      : status === 'denied'
        ? `Notifications are blocked — ${
            isIos()
              ? 'allow them in Settings › Notifications › Bay Area'
              : 'allow them in this browser’s site settings'
          }`
        : null

  return (
    <>
      {note && <p className="text-slate-400">{note}</p>}
      {blocked ? (
        <IconButton icon="🔕" label={blocked} onClick={() => setNote(note ? null : blocked)} />
      ) : status === 'on' ? (
        <>
          {!testDone && (
            <IconButton
              icon="🧪"
              label="Send a test notification"
              disabled={busy}
              onClick={() => run(sendTestPush, 'Test sent')}
            />
          )}
          <IconButton
            icon="🔔"
            label="Alert notifications are on — turn off"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const next = await disablePush()
                setTestDone(false)
                return next
              })
            }
          />
        </>
      ) : (
        <IconButton
          icon="🔕"
          label="Get alert notifications"
          disabled={busy}
          onClick={() => run(enablePush)}
        />
      )}
    </>
  )
}
