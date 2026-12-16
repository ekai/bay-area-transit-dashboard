import type { UptimeData } from '../App'
import { formatTimeAgo } from '../lib/time'

/** Whether the computer running the dashboard is online, for the page header. */
export default function InternetStatus({ uptime }: { uptime: UptimeData }) {
  if (uptime.error) return <p className="text-amber-400">Internet status unavailable</p>
  return (
    <p title={`The dashboard’s own connection. Checked ${formatTimeAgo(uptime.lastCheck)}`}>
      Internet{' '}
      <span className={uptime.up ? 'text-emerald-400' : 'font-medium text-amber-400'}>
        {uptime.up ? 'up' : 'down'}
      </span>{' '}
      · {uptime.uptime24h}% (24h)
      {uptime.lastOutage && (
        <span className="text-amber-500/80"> · outage {formatTimeAgo(uptime.lastOutage)}</span>
      )}
    </p>
  )
}
