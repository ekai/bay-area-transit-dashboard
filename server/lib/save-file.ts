import { promises as fs } from 'fs'
import path from 'path'

/** Windows won't replace a file while another program (antivirus, a backup) has it open. */
const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RETRY_MS = [50, 100, 200, 400, 800]

/**
 * Writes the whole file, making its folder if need be. It's written beside the old one and then
 * renamed over it, so a crash mid-write can't leave a truncated file.
 */
export async function saveFile(file: string, text: string, mode?: number): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, text, { mode })
  for (const wait of RETRY_MS) {
    try {
      return await fs.rename(tmp, file)
    } catch (err) {
      const { code = '' } = err as NodeJS.ErrnoException
      if (process.platform !== 'win32' || !LOCKED.has(code)) throw err
      await new Promise((done) => setTimeout(done, wait))
    }
  }
  await fs.rename(tmp, file)
}
