import { chosenFlows, runFlows } from './flows.mjs'

process.exitCode = runFlows({ list: chosenFlows(process.argv.slice(2)) }) ? 0 : 1
