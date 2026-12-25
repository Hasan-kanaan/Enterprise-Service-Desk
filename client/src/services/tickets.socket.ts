import { io, type Socket } from 'socket.io-client'
import { refreshSession } from './api'

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'
const socketUrl = `${new URL(apiUrl, window.location.origin).origin}/tickets`

/** working: on the ticket and able to act; false for staff who only read it. */
export type TicketViewer = {
  id: number
  displayName: string
  typing: boolean
  working: boolean
  editing?: string
}
type Handlers = {
  onChange: () => void
  onPresence: (viewers: TicketViewer[]) => void
}
type Watch = { handlers: Set<Handlers>; joinedBefore: boolean }

let socket: Socket | null = null
let activeToken: string | null = null
const watches = new Map<number, Watch>()

function join(current: Socket, ticketId: number) {
  current.emit('ticket:join', { ticketId }, (ack?: { ok?: boolean }) => {
    const watch = watches.get(ticketId)
    if (!ack?.ok || !watch || socket !== current) return
    // Anything that changed while this tab was not joined was missed.
    if (watch.joinedBefore) for (const handler of watch.handlers) handler.onChange()
    watch.joinedBefore = true
  })
}

function disconnectSocket() {
  socket?.disconnect()
  socket = null
  activeToken = null
}

function open(token: string) {
  activeToken = token
  const current = io(socketUrl, {
    autoConnect: false,
    withCredentials: true,
    auth: { token },
  })
  socket = current
  let refreshing = false

  const reauthenticate = () => {
    if (refreshing || socket !== current) return
    refreshing = true
    current.disconnect()
    void refreshSession()
      .then((session) => {
        if (!session || socket !== current) return
        activeToken = session.accessToken
        current.auth = { token: session.accessToken }
        current.connect()
      })
      .catch(() => {
        console.error('Live ticket session refresh failed')
      })
      .finally(() => {
        refreshing = false
      })
  }

  current.on('connect', () => {
    for (const ticketId of watches.keys()) join(current, ticketId)
  })
  current.on('ticket:changed', (payload: { ticketId?: unknown }) => {
    const watch = watches.get(Number(payload?.ticketId))
    for (const handler of watch?.handlers ?? []) handler.onChange()
  })
  current.on(
    'ticket:presence',
    (payload: { ticketId?: unknown; viewers?: unknown }) => {
      const watch = watches.get(Number(payload?.ticketId))
      if (!watch || !Array.isArray(payload.viewers)) return
      const viewers = (payload.viewers as TicketViewer[])
        .filter(
          (viewer) =>
            Number.isSafeInteger(viewer?.id) &&
            typeof viewer.displayName === 'string',
        )
        // Older servers send no working flag: everyone they listed worked it.
        .map((viewer) => ({ ...viewer, working: viewer.working !== false }))
      for (const handler of watch.handlers) handler.onPresence(viewers)
    },
  )
  current.on('connect_error', (error: Error) => {
    if (error.message === 'Unauthorized') reauthenticate()
  })
  current.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') reauthenticate()
  })
  current.connect()
}

/**
 * Watches one ticket live: `onChange` fires after any committed change (the
 * caller refetches), `onPresence` lists support staff on the ticket. Presence
 * only ever arrives for agents and managers working the ticket.
 */
export function watchTicket(token: string, ticketId: number, handlers: Handlers) {
  if (activeToken !== token) {
    disconnectSocket()
    open(token)
  }
  let watch = watches.get(ticketId)
  if (!watch) {
    watch = { handlers: new Set(), joinedBefore: false }
    watches.set(ticketId, watch)
    if (socket?.connected) join(socket, ticketId)
  }
  watch.handlers.add(handlers)
  return () => {
    const current = watches.get(ticketId)
    current?.handlers.delete(handlers)
    if (current && !current.handlers.size) {
      watches.delete(ticketId)
      socket?.emit('ticket:leave', { ticketId })
    }
    if (!watches.size) disconnectSocket()
  }
}

export function reportEditing(ticketId: number, field: string | null) {
  if (socket?.connected && watches.has(ticketId)) socket.emit('ticket:editing', { ticketId, field })
}

/** Tells colleagues on the ticket that this person is (still) typing. */
export function reportTyping(ticketId: number, typing: boolean) {
  if (socket?.connected && watches.has(ticketId))
    socket.emit('ticket:typing', { ticketId, typing })
}
