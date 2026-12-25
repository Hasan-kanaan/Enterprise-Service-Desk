import type { AuthResponse } from '@/types/auth'

export type Ending = 'leaving' | 'left' | 'ended'
type Fence = {
  id: string
  kind: 'session' | 'out' | 'network' | 'pending' | 'unknown'
  reason?: 'leaving' | 'left'
  until?: number
  v?: number
}
type Changed = (session: AuthResponse | null, ending?: Ending) => void
const key = 'service-desk:auth:v1'
const version = 2
const settleMs = 250
const isLeaving = (fence: Fence | null) =>
  fence?.kind === 'out' && fence.reason === 'leaving'
const isUnfinished = (fence: Fence | null) =>
  !!fence &&
  (fence.kind === 'unknown' ||
    isLeaving(fence) ||
    (fence.v !== version && fence.kind !== 'session'))

export class SessionCoordinationError extends Error {}

export class SessionCoordinator {
  private channel: BroadcastChannel | null = null
  private session: AuthResponse | null = null
  private revision = ''
  private disposed = false
  private waits = new Set<AbortController>()
  private claiming = false
  private unstored = false
  private leavingFrom = ''
  private endedElsewhere = ''
  private givenUp = false
  private timesGivenUp = 0
  quiet = false

  private readonly changed: Changed

  constructor(changed: Changed) {
    this.changed = changed
    try {
      this.channel = new BroadcastChannel(key)
      this.channel.onmessage = ({ data }) => {
        if (data?.type !== 'out') this.endedElsewhere = ''
        else if (typeof data.ended === 'string') this.endedElsewhere = data.ended
        const fence = this.read()
        if (!fence || data?.id !== fence.id) return // Delayed messages cannot undo logout/login.
        if (data.type === 'request') {
          if (
            this.revision === fence.id &&
            this.session &&
            fence.kind === 'session'
          )
            this.channel?.postMessage({
              type: 'session',
              id: fence.id,
              session: this.session,
            })
          return
        } else if (
          data.type === 'session' &&
          fence.kind === 'session' &&
          !this.ignores(fence) &&
          !this.givenUp &&
          typeof data.session?.accessToken === 'string' &&
          data.session?.user?.id
        ) {
          this.revision = fence.id
          this.session = data.session as AuthResponse
          this.changed(this.session)
        } else this.sync()
      }
    } catch {
    }
    window.addEventListener('storage', this.storageChanged)
    window.addEventListener('pageshow', this.sync)
    window.addEventListener('focus', this.sync)
    window.addEventListener('pagehide', this.pageHidden)
  }

  private read(): Fence | null {
    let value: string | null
    try {
      value = localStorage.getItem(key)
    } catch {
      return null
    }
    if (value === null) return null
    try {
      const fence = JSON.parse(value) as Fence
      if (
        typeof fence.id === 'string' &&
        ['session', 'out', 'network', 'pending'].includes(fence.kind) &&
        [undefined, version].includes(fence.v) &&
        [undefined, 'leaving', 'left'].includes(fence.reason)
      )
        return fence
    } catch {
      return { id: value, kind: 'unknown' }
    }
    return { id: value, kind: 'unknown' }
  }

  private async settledFence(mayBeOld: (fence: Fence | null) => boolean) {
    const until = Date.now() + settleMs
    const first = this.read()
    let fence = first
    while (mayBeOld(fence) && fence?.id === first?.id && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      fence = this.read()
    }
    return fence
  }

  private ignores(fence: Fence) {
    return this.claiming && fence.v !== version
  }

  private drop(fence: Fence) {
    const seenBefore = this.revision !== ''
    this.givenUp = false
    this.session = null
    this.revision = fence.id
    this.changed(
      null,
      fence.reason === 'leaving'
        ? 'leaving'
        : fence.reason === 'left' && seenBefore
          ? 'left'
          : 'ended',
    )
  }

  private storageChanged = (event: StorageEvent) => {
    if (event.key === key) this.sync()
  }

  sync = () => {
    const fence = this.read()
    if (
      fence &&
      fence.id !== this.revision &&
      (fence.kind === 'out' || fence.kind === 'session')
    ) {
      const loading = this.revision === '' && !fence.reason
      if (fence.kind === 'out') {
        if (!loading) this.drop(fence)
      } else if (!this.ignores(fence) && !this.givenUp)
        this.channel?.postMessage({ type: 'request', id: fence.id })
    }
  }

  private publish(
    kind: Fence['kind'],
    session: AuthResponse | null = null,
    reason?: Fence['reason'],
    ended?: string,
    keep = true,
  ) {
    const fence: Fence = {
      id: crypto.randomUUID(),
      kind,
      v: version,
      ...(reason ? { reason } : {}),
      ...(kind === 'network' ? { until: Date.now() + 2000 } : {}),
    }
    localStorage.setItem(key, JSON.stringify(fence))
    this.revision = fence.id
    if (keep && (kind === 'session' || kind === 'out')) {
      this.givenUp = false
      this.session = session
      this.changed(session, session ? undefined : (reason ?? 'ended'))
    }
    this.channel?.postMessage({ type: kind, id: fence.id, session, ended })
  }

  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.disposed || !navigator.locks)
      throw new SessionCoordinationError(
        'Use a current browser over HTTPS with site storage enabled to restore your session safely.',
      )
    const probe = `${key}:probe`
    try {
      localStorage.setItem(probe, '1')
      localStorage.removeItem(probe)
    } catch {
      throw new SessionCoordinationError(
        'Enable site storage in your browser to restore your session safely.',
      )
    }
    return this.locked(work)
  }

  private async locked<T>(work: () => Promise<T>): Promise<T> {
    const abort = new AbortController()
    this.waits.add(abort)
    const timer = window.setTimeout(() => abort.abort(), 20000)
    try {
      return await navigator.locks.request(
        key,
        { signal: abort.signal },
        async () => {
          clearTimeout(timer)
          return work()
        },
      )
    } finally {
      clearTimeout(timer)
      this.waits.delete(abort)
    }
  }

  async refresh(
    request: () => Promise<AuthResponse>,
    rejected: (error: unknown) => boolean,
  ) {
    const started = this.read()?.id
    const timesGivenUp = this.timesGivenUp
    const gaveUp = () => timesGivenUp !== this.timesGivenUp
    return this.exclusive(async () => {
      const fence = await this.settledFence((mark) => mark?.kind === 'pending')
      if (gaveUp()) return null
      if (isLeaving(fence) || (isUnfinished(fence) && !this.session)) {
        this.adoptUnfinished()
        return null
      }
      if (
        fence?.kind === 'unknown' ||
        (fence?.kind === 'out' &&
          (fence.reason || fence.v !== version || fence.id !== started))
      ) {
        this.drop(fence)
        return null
      }
      if (fence?.kind === 'network' && (fence.until ?? 0) > Date.now())
        throw new Error('Session connection temporarily unavailable')
      if (fence?.id !== started) {
        if (fence?.kind === 'session' && !this.givenUp) {
          if (this.revision !== fence.id || !this.session) {
            this.channel?.postMessage({ type: 'request', id: fence.id })
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          if (this.revision === fence.id && this.session) return this.session
          if (gaveUp()) return null
        }
      }
      if (this.disposed) throw new Error('Session coordinator disposed')
      this.publish('pending')
      try {
        const session = await request()
        if (this.disposed) throw new Error('Session coordinator disposed')
        if (isLeaving(this.read())) return null
        const keep = !gaveUp()
        this.publish('session', session, undefined, undefined, keep)
        return keep ? session : null
      } catch (error) {
        if (this.disposed) throw error
        if (isLeaving(this.read())) return null
        if (rejected(error)) {
          this.publish('out')
          return null
        }
        this.publish('network')
        throw error
      }
    })
  }

  /** Publishes the session; any other answer (a code step) is returned as is. */
  login<T extends object>(
    request: () => Promise<AuthResponse | T>,
    endServerSession: () => Promise<boolean>,
  ) {
    return this.exclusive(async () => {
      if (isUnfinished(this.read()) && (await endServerSession()))
        this.publish('out', null, 'left')
      const result = await request()
      if (!this.disposed && 'accessToken' in result)
        this.publish('session', result as AuthResponse)
      return result
    })
  }

  changePassword(request: () => Promise<unknown>, rejected: (error: unknown) => boolean) {
    return this.exclusive(async () => {
      try {
        await request()
        this.end()
      } catch (error) {
        if (rejected(error)) this.end()
        throw error
      }
    })
  }

  private end() {
    if (!isLeaving(this.read())) this.publish('out')
  }

  private startLeaving() {
    try {
      this.publish('out', null, 'leaving')
      this.unstored = false
    } catch {
      this.unstored = true
      this.session = null
      this.changed(null, 'leaving')
    }
  }

  private adoptUnfinished() {
    const fence = this.read()
    if (fence && isLeaving(fence)) {
      this.drop(fence)
      return
    }
    this.quiet = true
    this.startLeaving()
  }

  leave() {
    this.quiet = false
    const fence = this.read()
    this.leavingFrom =
      fence?.kind === 'session' && fence.id === this.revision ? fence.id : ''
    if (fence?.kind === 'out' && fence.reason) this.drop(fence)
    else {
      this.claiming = true
      this.startLeaving()
    }
  }

  resumeLeaving() {
    const fence = this.read()
    if (!fence || !isLeaving(fence)) return false
    this.drop(fence)
    return true
  }

  waitUntil() {
    const fence = this.read()
    return isLeaving(fence) ? (fence?.until ?? 0) : 0
  }

  private postpone(ms: number) {
    const fence = this.read()
    if (this.disposed || !fence || !isLeaving(fence)) return
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ ...fence, until: ms ? Date.now() + ms : undefined }),
      )
    } catch {
      this.unstored = true
    }
  }

  unfinished() {
    return this.unstored || isLeaving(this.read())
  }

  private sameSessionEnded() {
    return this.leavingFrom !== '' && this.endedElsewhere === this.leavingFrom
  }

  private async alreadySignedOut() {
    if (this.unstored || !navigator.locks || !this.sameSessionEnded()) return false
    await new Promise((resolve) => setTimeout(resolve, settleMs))
    return !this.disposed && this.sameSessionEnded() && isLeaving(this.read())
  }

  async finishLeaving(
    request: () => Promise<void>,
    {
      wait,
      claim = false,
      retryAfterMs,
    }: {
      wait: boolean
      claim?: boolean
      retryAfterMs: (error: unknown) => number
    },
  ): Promise<'done' | 'over' | 'busy'> {
    const work = async (waited = false) => {
      const fence = await this.settledFence((mark) => waited && isLeaving(mark))
      if (!this.unstored && !isLeaving(fence)) {
        const overtaken =
          claim &&
          this.claiming &&
          !!fence &&
          fence.v !== version &&
          fence.kind !== 'out'
        this.claiming = false
        if (!overtaken) {
          this.sync()
          return 'over'
        }
        this.startLeaving()
      }
      this.claiming = false
      if (!wait && this.waitUntil() > Date.now()) return 'busy'
      if (await this.alreadySignedOut()) {
        this.publish('out', null, 'left')
        return 'over'
      }
      try {
        await request()
      } catch (error) {
        this.postpone(retryAfterMs(error))
        throw error
      }
      if (this.disposed) return 'over'
      if (this.unstored) {
        this.unstored = false
        this.changed(null, 'left')
      } else this.publish('out', null, 'left', this.leavingFrom || undefined)
      this.leavingFrom = ''
      return 'done'
    }
    try {
      if (!navigator.locks) return await work()
      const result = await navigator.locks.request(key, { ifAvailable: true }, (lock) =>
        lock ? work() : 'busy' as const,
      )
      return wait && result === 'busy' ? await this.locked(() => work(true)) : result
    } finally {
      if (claim) this.claiming = false
    }
  }

  forget() {
    this.givenUp = true
    this.timesGivenUp++
    this.session = null
    this.changed(null, 'ended')
  }

  revisionId() {
    return this.read()?.id
  }

  invalidate(started = this.read()?.id) {
    return this.exclusive(async () => {
      if (this.read()?.id === started) this.publish('out')
    })
  }

  private pageHidden = (event: PageTransitionEvent) => {
    if (!event.persisted) this.dispose()
  }

  dispose() {
    this.disposed = true
    this.waits.forEach((abort) => abort.abort())
    this.channel?.close()
    window.removeEventListener('storage', this.storageChanged)
    window.removeEventListener('pageshow', this.sync)
    window.removeEventListener('focus', this.sync)
    window.removeEventListener('pagehide', this.pageHidden)
    this.session = null
  }
}
