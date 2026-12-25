import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const reason = (error) => (error instanceof Error ? error.message : String(error))

async function stop(child, wait) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((accept) => child.once('exit', accept))
  child.kill()
  await Promise.race([exited, delay(wait, undefined, { ref: false })])
}

export async function cleanUp({
  profile,
  prefix,
  processes = [],
  steps = [],
  remove = rmSync,
  warn = console.warn,
  attempts = 20,
  wait = 500,
  exitWait = 5000,
}) {
  const attempt = async (label, run) => {
    try {
      await run()
    } catch (error) {
      warn(`WARNING: cleanup: ${label}: ${reason(error)}`)
    }
  }
  await attempt('late browser errors', () =>
    process.on('unhandledRejection', (error) =>
      warn(`WARNING: after the flow ended: ${reason(error)}`),
    ),
  )
  for (const step of steps) await attempt('closing the browser', step)
  for (const child of processes) await attempt('stopping a process', () => stop(child, exitWait))
  const path = resolve(profile)
  if (!path.startsWith(resolve(tmpdir()) + sep) || !path.includes(prefix)) {
    warn(`WARNING: cleanup: ${profile} is not this flow's temp folder, so it was left alone`)
    return false
  }
  let last
  for (let n = 0; n < attempts; n++) {
    try {
      remove(path, { recursive: true, force: true })
      return true
    } catch (error) {
      last = error
      if (n < attempts - 1) await delay(wait)
    }
  }
  warn(`WARNING: cleanup: could not remove ${path} after ${attempts} tries: ${reason(last)}`)
  return false
}
