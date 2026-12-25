export function watcherFixture() {
  const people = [
    { id: 71, displayName: 'Hana Employee', jobTitle: 'Designer', department: 'Human Resources', lineManager: false },
    { id: 72, displayName: 'Hana Plain', jobTitle: null, department: null, lineManager: false },
    { id: 73, displayName: 'Lina Manager', jobTitle: 'Head of Design', department: 'Human Resources', lineManager: true },
    { id: 74, displayName: 'Omar Agent', jobTitle: null, department: 'Support', lineManager: false },
  ]
  const fixture = {
    people,
    allowed: people.map(({ id }) => id),
    refusal: null,
    adds: [],
    respond(request, tickets, userId) {
      const url = new URL(request.url)
      const match = url.pathname.match(/^\/tickets\/(\d+)\/watchers(?:\/(\d+|candidates|line-managers))?$/)
      if (!match) return null
      const ticket = tickets.find((item) => item.id === Number(match[1]))
      ticket.watchers ??= []
      const free = people.filter((person) => fixture.allowed.includes(person.id) && !ticket.watchers.some((w) => w.user.id === person.id))
      if (match[2] === 'line-managers')
        return [200, free.filter((person) => person.lineManager).map(({ lineManager: _lineManager, ...person }) => person)]
      if (match[2] === 'candidates') {
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        return [200, free.filter((person) => person.displayName.toLowerCase().includes(search))]
      }
      if (request.method === 'DELETE') {
        ticket.watchers = ticket.watchers.filter((w) => w.user.id !== Number(match[2]))
        return [200, { removed: true }]
      }
      const { userId: added } = JSON.parse(request.postData)
      fixture.adds.push(added)
      if (fixture.refusal) return [fixture.refusal.status, { message: fixture.refusal.message }]
      const person = people.find(({ id }) => id === added)
      const row = { createdAt: new Date().toISOString(), user: { id: person.id, displayName: person.displayName }, addedBy: { id: userId, displayName: 'Added by' } }
      ticket.watchers.push(row)
      return [201, row]
    },
  }
  return fixture
}
