import { getSettings } from '../../lib/settings.js'
import { nearestStop } from '../transit511.js'
import { linesAtStop } from './stop-lines.js'
import type { ActransitProfile, BusPanel } from './types.js'

/** Someone farther from any AC Transit stop than this isn't served by it. */
const NEARBY_MI = 1

/**
 * The stops and lines the AC Transit card shows, which the widget and alert watcher follow too:
 * the household's choices, or until there are any, every line at the stop nearest home. None when
 * AC Transit doesn't run there.
 */
export async function busProfiles(): Promise<ActransitProfile[]> {
  const { buses, home } = getSettings()
  if (buses) return Promise.all(buses.map(profileFor))
  const stop = await nearestStop('AC', home, NEARBY_MI)
  return stop ? [await profileFor({ stop: stop.id, stopName: stop.name })] : []
}

async function profileFor({ stop, stopName, line, label }: BusPanel): Promise<ActransitProfile> {
  return {
    cacheKey: `${stop}:${line ?? '*'}:${label ?? ''}`,
    stopCode: stop,
    ...(line ? { line } : {}),
    /** An empty list matches any line, for when the stop's lines can't be looked up. */
    lineFilters: line ? [line] : [...new Set((await linesAtStop(stop)).map((l) => l.line))],
    routeDisplay: label ?? (line ? `Line ${line}` : 'All lines'),
    stopLabel: stopName,
  }
}

/**
 * 511 operator ids come from gtfsoperators + optional ACTRANSIT_511_AGENCY only.
 * Do not append ACTransit/AT when we already have an id — 511 returns 404 Invalid Agency for those
 * on AC Transit stops and spams the console even though AC works.
 */
export function ordered511Agencies(
  resolved511: string | null,
  agencyConfigured: string | undefined
): string[] {
  const primary = [resolved511, agencyConfigured].filter((a): a is string => Boolean(a))
  const unique = [...new Set(primary)]
  if (unique.length > 0) return unique
  return ['AC', 'ACTransit', 'AT']
}
