import { pageFixture } from './list-fixture.mjs'

const fields = { title: 'TITLE', description: 'DESCRIPTION', categoryId: 'CATEGORY', tagIds: 'TAGS', affectedRegionIds: 'REGIONS', affectedDepartmentIds: 'DEPARTMENTS' }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function ticketChangesFixture() {
  const rows = []
  const record = (ticket, field, after, person) => {
    rows.unshift({
      ticketId: ticket.id,
      id: rows.length + 1,
      field: fields[field],
      question: null,
      before: String(ticket[field]),
      after: String(after),
      createdAt: new Date().toISOString(),
      changedBy: { id: person.id, displayName: person.displayName },
    })
    ticket[field] = after
  }
  return {
    page: (ticketId, url) => pageFixture(rows.filter((row) => row.ticketId === ticketId).map(({ ticketId: _, ...row }) => row), url),
    change: record,
    save(ticket, { base = {}, ...body }, person) {
      const conflicts = Object.keys(fields).filter(
        (field) => field in body && field in base && !same(ticket[field], base[field]) && !same(ticket[field], body[field]),
      )
      if (conflicts.length)
        return [409, { code: 'TICKET_FIELDS_CHANGED', message: 'Someone also changed this. Choose which version to keep. Nothing was saved yet.', conflicts: conflicts.map((field) => ({ field })) }]
      for (const [field, value] of Object.entries(body))
        if (fields[field] && !same(ticket[field], value)) record(ticket, field, value, person)
        else ticket[field] = value
      return [200, ticket]
    },
  }
}
