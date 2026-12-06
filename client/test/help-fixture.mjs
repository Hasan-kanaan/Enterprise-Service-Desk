// In-memory stand-in for /help/articles used by the browser flows.
export function helpFixture() {
  const now = () => new Date().toISOString()
  let nextId = 900
  let nextVersion = 9000
  const articles = []
  const support = (user) => user.role === 'AGENT' || user.role === 'MANAGER'
  const person = (user) => ({ id: user.id, displayName: user.displayName ?? `User ${user.id}` })
  const version = (a, id) => a.versions.find((v) => v.id === id) ?? null
  const counts = (a) => ({
    helpful: [...a.votes.values()].filter(Boolean).length,
    notHelpful: [...a.votes.values()].filter((v) => !v).length,
  })
  const live = (a) => a.publishedVersionId !== null && a.status !== 'ARCHIVED'
  const managed = (a, user) => ({
    id: a.id, status: a.status, live: live(a), categoryId: a.categoryId, sourceTicketId: a.sourceTicketId,
    reviewNote: a.reviewNote, author: a.author, submittedAt: null, publishedAt: a.publishedAt, publishedBy: null,
    archivedAt: null, createdAt: a.createdAt, updatedAt: a.updatedAt,
    current: version(a, a.currentVersionId), published: version(a, a.publishedVersionId),
    canPublish: user.role === 'MANAGER',
    myFeedback: a.votes.get(user.id) ?? null,
    feedback: counts(a),
  })
  const addVersion = (a, user, title, body) => {
    const v = { id: nextVersion++, versionNumber: a.versions.length + 1, title, body, createdAt: now(), createdBy: person(user) }
    a.versions.push(v)
    a.currentVersionId = v.id
    a.updatedAt = now()
  }
  const fixture = {
    articles,
    requests: [],
    seed(user, title, body, published = true) {
      const a = { id: nextId++, status: 'DRAFT', categoryId: null, sourceTicketId: null, reviewNote: null, author: person(user),
        publishedAt: null, publishedVersionId: null, currentVersionId: null, createdAt: now(), updatedAt: now(), versions: [], votes: new Map() }
      addVersion(a, user, title, body)
      if (published) Object.assign(a, { status: 'PUBLISHED', publishedVersionId: a.currentVersionId, publishedAt: now() })
      articles.push(a)
      return a
    },
    respond(request, user) {
      const url = new URL(request.url)
      const path = url.pathname
      const body = request.postData ? JSON.parse(request.postData) : {}
      fixture.requests.push({ method: request.method, path, body })
      if (path === '/help/articles' && request.method === 'GET') {
        const status = url.searchParams.get('status')
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        const items = articles
          .filter((a) => (!support(user) || !status || status === 'PUBLISHED' ? live(a) : a.status === status))
          .filter((a) => {
            const v = version(a, support(user) && status !== 'PUBLISHED' ? a.currentVersionId : a.publishedVersionId)
            return !search || `${v.title} ${v.body}`.toLowerCase().includes(search)
          })
          .sort((x, y) => y.id - x.id)
          .map((a) => ({
            id: a.id,
            title: version(a, support(user) && status && status !== 'PUBLISHED' ? a.currentVersionId : (a.publishedVersionId ?? a.currentVersionId)).title,
            categoryId: a.categoryId, publishedAt: a.publishedAt, updatedAt: a.updatedAt,
            ...(support(user) ? { status: a.status, live: live(a), author: a.author, feedback: counts(a) } : {}),
          }))
        return [200, { items, hasMore: false, nextCursor: null }]
      }
      if (path === '/help/articles' && request.method === 'POST') {
        if (!support(user)) return [403, { message: 'Only agents and managers can edit articles' }]
        const a = fixture.seed(user, body.title, body.body, false)
        a.categoryId = body.categoryId ?? null
        a.sourceTicketId = body.sourceTicketId ?? null
        return [201, managed(a, user)]
      }
      const match = path.match(/^\/help\/articles\/(\d+)(?:\/(.+))?$/)
      if (!match) return [404, { message: 'Unknown help endpoint' }]
      const a = articles.find((item) => item.id === Number(match[1]))
      if (!a || (!support(user) && !live(a))) return [404, { message: 'Article not found' }]
      const action = match[2]
      if (!action && request.method === 'GET') {
        if (support(user)) return [200, managed(a, user)]
        const v = version(a, a.publishedVersionId)
        return [200, { id: a.id, title: v.title, body: v.body, categoryId: a.categoryId, publishedAt: a.publishedAt, updatedAt: v.createdAt, myFeedback: a.votes.get(user.id) ?? null }]
      }
      if (action === 'feedback' && request.method === 'PUT') {
        if (!live(a)) return [404, { message: 'Article not found' }]
        a.votes.set(user.id, body.helpful)
        if (body.fromSuggestion) a.fromSuggestion = true
        return [200, { helpful: body.helpful }]
      }
      if ((action === 'opened' || action === 'solved') && request.method === 'POST') {
        if (!live(a)) return [404, { message: 'Article not found' }]
        a[action] = [...(a[action] ?? []), action === 'opened' ? body.source : user.id]
        return [200, {}]
      }
      if (!support(user)) return [403, { message: 'Only agents and managers can edit articles' }]
      const manager = user.role === 'MANAGER'
      if (!action && request.method === 'PUT') {
        if (body.expectedVersionId !== a.currentVersionId) return [409, { message: 'Someone saved a newer version; reload before editing' }]
        addVersion(a, user, body.title, body.body)
        a.categoryId = body.categoryId ?? null
        if (a.status === 'PUBLISHED') a.status = 'DRAFT'
        return [200, managed(a, user)]
      }
      if (action === 'submit') { a.status = 'IN_REVIEW'; a.reviewNote = null; return [200, managed(a, user)] }
      if (action === 'publish') {
        if (!manager) return [403, { message: 'Only managers can review and publish' }]
        Object.assign(a, { status: 'PUBLISHED', publishedVersionId: a.currentVersionId, publishedAt: now(), reviewNote: null })
        return [200, managed(a, user)]
      }
      if (action === 'request-changes') {
        if (!manager) return [403, {}]
        Object.assign(a, { status: 'DRAFT', reviewNote: body.note })
        return [200, managed(a, user)]
      }
      if (action === 'archive') { if (!manager) return [403, {}]; a.status = 'ARCHIVED'; return [200, managed(a, user)] }
      if (action === 'restore') { if (!manager) return [403, {}]; a.status = a.publishedVersionId === a.currentVersionId ? 'PUBLISHED' : 'DRAFT'; return [200, managed(a, user)] }
      if (action === 'versions')
        return [200, [...a.versions].reverse().map((v) => ({ ...v, body: undefined, current: v.id === a.currentVersionId, published: v.id === a.publishedVersionId }))]
      const versionMatch = action.match(/^versions\/(\d+)(\/restore)?$/)
      if (versionMatch) {
        const v = version(a, Number(versionMatch[1]))
        if (!v) return [404, { message: 'Version not found' }]
        if (!versionMatch[2]) return [200, v]
        addVersion(a, user, v.title, v.body)
        if (a.status === 'PUBLISHED') a.status = 'DRAFT'
        return [200, managed(a, user)]
      }
      return [404, { message: 'Unknown help endpoint' }]
    },
  }
  return fixture
}
