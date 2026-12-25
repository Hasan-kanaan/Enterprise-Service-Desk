import { closeForMaintenance, COPIES, ensureSecrets, inMaintenance, openAfterMaintenance, readSecrets, stack, updateOneByOne } from './docker.mjs'

const [command = 'help', ...rest] = process.argv.slice(2)
const port = process.env.DESK_PORT ?? '8443'

const maintenanceNote = 'People see the maintenance page. Open again with: node deploy/desk.mjs maintenance off'

const commands = {
  async up() {
    const created = ensureSecrets()
    const desk = stack()
    desk.run('build')
    desk.run('up', '--detach', '--no-build', '--wait')
    console.log(`
The service desk runs with ${COPIES.length} copies.

  Service desk   https://desk.localhost:${port}
  Emails         http://localhost:${process.env.MAIL_PORT ?? '8026'}
  Charts         http://localhost:${process.env.GRAFANA_PORT ?? '3001'}   (admin, password: GRAFANA_PASSWORD in deploy/.env)
  Prometheus     http://localhost:${process.env.PROMETHEUS_PORT ?? '9090'}
${created ? '\nNew passwords were saved in deploy/.env. The first super admin needs INITIAL_SETUP_SECRET from that file.\n' : ''}`)
    if (inMaintenance(desk)) console.log(maintenanceNote)
  },
  async status() {
    const desk = stack()
    desk.run('ps', '--all')
    if (inMaintenance(desk)) console.log(`\n${maintenanceNote}`)
  },
  async logs() {
    stack().run('logs', '--tail', '100', ...rest)
  },
  async update() {
    readSecrets()
    await updateOneByOne(stack())
    console.log('All copies run the new version')
  },
  async copies() {
    const wanted = rest.length ? rest : COPIES
    const unknown = wanted.filter((name) => !COPIES.includes(name))
    if (unknown.length) throw new Error(`Unknown copy: ${unknown.join(', ')}. Use ${COPIES.join(', ')}`)
    console.log(stack().sendPeopleTo(wanted).text)
  },
  async maintenance() {
    const [wanted] = rest
    if (!['on', 'off'].includes(wanted)) throw new Error('Use maintenance on or maintenance off')
    readSecrets()
    const desk = stack()
    if (wanted === 'on') {
      closeForMaintenance(desk)
      console.log(`Both servers are off. ${maintenanceNote}`)
    } else {
      await openAfterMaintenance(desk)
      console.log('Both servers run again and people can work')
    }
  },
  async proof() {
    ensureSecrets()
    const { prove } = await import('./proof/prove.mjs')
    await prove({ keep: rest.includes('--keep') })
  },
  async compare() {
    ensureSecrets()
    const { compare } = await import('./proof/compare.mjs')
    await compare()
  },
  async stop() {
    stack().run('down')
  },
  async delete() {
    if (!rest.includes('--yes')) throw new Error('This deletes every ticket, account and file. Add --yes to do it.')
    stack().run('down', '--volumes')
  },
  async help() {
    console.log(`node deploy/desk.mjs <command>

  up                 build and start everything
  status             show what is running
  logs [name]        show the last log lines, for example: logs api-1
  update             put a new version live, one copy at a time
  copies api-1 ...   send people only to these copies
  maintenance on     show everyone the maintenance page and switch the copies off
  maintenance off    start the copies and let people in again
  proof              start a separate test copy of everything and prove it works
  compare            measure every setup with 1,000 people and 100,000 tickets
  stop               stop everything and keep the data
  delete --yes       stop everything and delete the data`)
  },
}

try {
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command: ${command}`)
  await commands[command]()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
