import { spawn } from 'node:child_process'
import { watch } from 'node:fs'

/**
 * Runs the server for `npm run dev`, starting it again after an edit and also after a crash.
 * `tsx watch` does only the first: a server that crashes stays down until someone edits a file.
 */
const CRASH_WAIT_MS = 3000
/** An editor, or a git checkout, writes several files at once. */
const EDIT_WAIT_MS = 200

let server
let timer
let stopping = false
/** The server is on its way down because of an edit, so there's no need to wait. */
let edited = false

function start() {
  edited = false
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { stdio: 'inherit' })
  server.on('exit', (code, signal) => {
    server = undefined
    if (stopping) process.exit(code ?? 0)
    if (!edited) console.log(`[serve] server stopped (${signal ?? `code ${code}`}), restarting`)
    startIn(edited ? 0 : CRASH_WAIT_MS)
  })
}

function startIn(ms) {
  clearTimeout(timer)
  timer = setTimeout(start, ms)
}

watch('server', { recursive: true }, (_event, file) => {
  if (stopping || !file?.endsWith('.ts')) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (!server) return start()
    edited = true
    server.kill('SIGTERM')
  }, EDIT_WAIT_MS)
})

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopping = true
    clearTimeout(timer)
    if (server) server.kill(signal)
    else process.exit(0)
  })
}

start()
