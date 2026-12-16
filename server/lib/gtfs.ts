import { parse } from 'csv-parse/sync'
import unzipper from 'unzipper'

/** Reading GTFS timetables (the ferry, Caltrain, and Buses & Light Rail cards): the zip, its calendar, dates. */

const TZ = 'America/Los_Angeles'

export type GtfsRow = Record<string, string>

/** Which services run on which days. */
export interface ServiceCalendar {
  calendar: { serviceId: string; start: string; end: string; days: boolean[] }[]
  exceptions: { serviceId: string; date: string; added: boolean }[]
}

/**
 * The zip without anything after its end-of-central-directory record. 511's download has an HTML
 * page appended to the archive; `unzip` shrugs that off, but unzipper looks for the record at the
 * very end and fails with FILE_ENDED.
 */
function trimZipTrailer(zip: Buffer): Buffer {
  /** "PK\x05\x06": the archive's own record follows all entry data, so it is the last one. */
  const at = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (at < 0 || at + 22 > zip.length) return zip
  const end = at + 22 + zip.readUInt16LE(at + 20)
  return end <= zip.length ? zip.subarray(0, end) : zip
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

/** The named tables' rows (empty when a table is missing), and the service calendar. */
export async function readGtfs<T extends string>(
  zip: Buffer,
  tables: T[]
): Promise<Record<T, GtfsRow[]> & { services: ServiceCalendar }> {
  const directory = await unzipper.Open.buffer(trimZipTrailer(zip))
  const read = async (name: string): Promise<GtfsRow[]> => {
    const file = directory.files.find((f) => f.path.endsWith(`${name}.txt`))
    return file
      ? (parse((await file.buffer()).toString('utf8'), {
          columns: true,
          skip_empty_lines: true,
          bom: true,
        }) as GtfsRow[])
      : []
  }
  const rows = {} as Record<T, GtfsRow[]>
  for (const name of tables) rows[name] = await read(name)
  const services: ServiceCalendar = {
    calendar: (await read('calendar')).map((c) => ({
      serviceId: c.service_id,
      start: c.start_date,
      end: c.end_date,
      days: DAYS.map((d) => c[d] === '1'),
    })),
    exceptions: (await read('calendar_dates')).map((x) => ({
      serviceId: x.service_id,
      date: x.date,
      added: x.exception_type === '1',
    })),
  }
  return { ...rows, services }
}

/**
 * Goes through a table a row at a time, giving only the columns asked for, in that order ('' for one
 * it lacks). SF Muni's stop times are 94 MB, which read at once would hold up every other request for
 * seconds and take hundreds of MB.
 */
export async function eachGtfsRow(
  zip: Buffer,
  table: string,
  columns: readonly string[],
  onRow: (cells: string[]) => void
): Promise<void> {
  const directory = await unzipper.Open.buffer(trimZipTrailer(zip))
  const file = directory.files.find((f) => f.path.endsWith(`${table}.txt`))
  if (!file) return
  /** Quotes are rare in these, and splitting at the commas is several times faster than parsing. */
  const cellsOf = (line: string) =>
    line.includes('"') ? (parse(line) as string[][])[0] : line.split(',')
  let at: number[] | null = null
  const read = (text: string) => {
    const line = text.endsWith('\r') ? text.slice(0, -1) : text
    if (!line) return
    const cells = cellsOf(line)
    if (at) onRow(at.map((i) => cells[i] ?? ''))
    else at = columns.map((c) => cells.indexOf(c))
  }
  /** This also drops the byte-order mark. */
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of file.stream()) {
    const lines = (rest + decoder.decode(chunk as Buffer, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    lines.forEach(read)
  }
  read(rest)
}

/**
 * Padded to "HH:MM": 511 writes morning times as "6:30:00", and taking the first five characters
 * of that ("6:30:") silently dropped every sailing before 10 AM.
 */
export function hhmm(raw: string | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec((raw ?? '').trim())
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null
}

/** A Pacific calendar date: "YYYYMMDD" plus weekday (0 = Monday, matching GTFS calendar order). */
export type ServiceDate = { ymd: string; iso: string; weekday: number; label: string }

/** Noon UTC on the Pacific date: calendar arithmetic without DST edge cases. */
export function serviceDateOf(d: Date): ServiceDate {
  const iso = d.toISOString().slice(0, 10)
  return {
    ymd: iso.replace(/-/g, ''),
    iso,
    weekday: (d.getUTCDay() + 6) % 7,
    label: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
  }
}

export function serviceDate(dayOffset: number): ServiceDate {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
  const d = new Date(`${today}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dayOffset)
  return serviceDateOf(d)
}

export function activeServices(tt: ServiceCalendar, date: ServiceDate): Set<string> {
  const out = new Set(
    tt.calendar
      .filter((c) => c.start <= date.ymd && date.ymd <= c.end && c.days[date.weekday])
      .map((c) => c.serviceId)
  )
  for (const x of tt.exceptions) {
    if (x.date !== date.ymd) continue
    if (x.added) out.add(x.serviceId)
    else out.delete(x.serviceId)
  }
  return out
}
