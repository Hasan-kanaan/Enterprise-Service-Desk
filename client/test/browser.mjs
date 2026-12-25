import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const installed = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]

export function startBrowser({
  prefix,
  args = [],
  executable = process.env.BROWSER_PATH || installed.find(existsSync),
  before = ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0'],
  startLimit = 60_000,
  tries = 2,
  warn = console.warn,
}) {
  assert(executable, 'Set BROWSER_PATH to an installed Chromium browser')
  const profile = mkdtempSync(join(tmpdir(), prefix))
  const children = []
  let current

  const launch = () => {
    const data = join(profile, `browser-${children.length + 1}`)
    mkdirSync(data)
    const output = join(data, 'output.log')
    const file = openSync(output, 'w')
    const child = spawn(executable, [...before, `--user-data-dir=${data}`, ...args, 'about:blank'], {
      windowsHide: true,
      stdio: ['ignore', file, file],
    })
    closeSync(file)
    current = { child, data, output, started: Date.now(), error: null }
    child.on('error', (error) => {
      current.error = error
    })
    children.push(child)
  }

  const openPort = () => {
    try {
      return /^(\d+)\r?\n/.exec(readFileSync(join(current.data, 'DevToolsActivePort'), 'utf8'))?.[1]
    } catch {
      return undefined
    }
  }

  const waitForPort = async () => {
    for (;;) {
      const port = openPort()
      if (port) return port
      const { child, error, output, started } = current
      const ended = error || child.exitCode !== null || child.signalCode !== null
      if (!ended && Date.now() - started < startLimit) {
        await delay(100)
        continue
      }
      const reason = error
        ? error.message
        : ended
          ? `it ended with ${child.exitCode ?? child.signalCode}`
          : `it was not ready within ${startLimit / 1000} seconds`
      throw Error(`The browser did not start: ${reason}\n${readFileSync(output, 'utf8').slice(-2000)}`.trim())
    }
  }

  launch()
  const browser = {
    profile,
    processes: children,
    port: undefined,
    async ready() {
      for (let attempt = 1; ; attempt++) {
        try {
          browser.port = await waitForPort()
          return browser.port
        } catch (error) {
          current.child.kill()
          if (attempt >= tries) throw error
          warn(`WARNING: ${error.message}\nTrying once more.`)
          launch()
        }
      }
    },
  }
  return browser
}
