import { execFile } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'

/**
 * Reaps esbuild helpers left behind by earlier runs of this project.
 *
 * Vite and tsx each start an esbuild service process (`esbuild --service=… --ping`). It normally
 * exits when its parent does, but when the parent dies abruptly — the dev stack has died with
 * SIGBUS when the external drive it runs from briefly became unreadable — the helper can be left
 * reparented to launchd and spinning. Three such helpers once ran for 16–21 days at about two cores
 * each and ignored SIGTERM.
 *
 * An esbuild service whose parent is launchd (PPID 1) has no one to serve, so only those are
 * killed, and only ones whose binary lives in this project's node_modules.
 */

const NODE_MODULES = path.resolve(fileURLToPath(import.meta.url), '../../../node_modules') + '/'
const SWEEP_MS = 10 * 60 * 1000

export function orphanedEsbuildPids(psOutput: string, nodeModules = NODE_MODULES): number[] {
  return psOutput.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!m || m[2] !== '1') return []
    const command = m[3]
    const isEsbuild =
      command.startsWith(nodeModules) && /\/@esbuild\/[^/]+\/bin\/esbuild --service=/.test(command)
    return isEsbuild ? [Number(m[1])] : []
  })
}

function sweep(): void {
  execFile('ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
    if (err) return
    for (const pid of orphanedEsbuildPids(out)) {
      try {
        /** A stuck helper ignores SIGTERM, and an orphan has no work to lose. */
        process.kill(pid, 'SIGKILL')
        console.log(`[orphans] killed leftover esbuild helper ${pid}`)
      } catch {
        /** Already gone, or not ours to signal. */
      }
    }
  })
}

let timer: NodeJS.Timeout | undefined

/** Sweeps now and every 10 minutes. */
export function startOrphanSweeper(): void {
  /** Windows has no `ps`, and no launchd to leave them with. */
  if (timer || process.platform === 'win32') return
  sweep()
  timer = setInterval(sweep, SWEEP_MS)
  timer.unref()
}

export function stopOrphanSweeper(): void {
  if (timer) clearInterval(timer)
  timer = undefined
}
