/**
 * Register before other server imports so early async work (e.g. uptime checks)
 * cannot trigger unhandled rejections before handlers exist.
 */
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason)
  if (reason instanceof Error && reason.stack) {
    console.error(reason.stack)
  }
})

process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err)
  if (err.stack) console.error(err.stack)
  process.exit(1)
})
