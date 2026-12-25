import { io, type Socket } from 'socket.io-client'
import { refreshSession } from './api'
import { closedForMaintenance, leaveForMaintenance } from '@/lib/maintenance'

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'
const socketUrl = `${new URL(apiUrl, window.location.origin).origin}/notifications`

export type NotificationChangeKind = 'created' | 'read' | 'resync'
type Listener = (kind: NotificationChangeKind) => void

let socket: Socket | null = null
let activeToken: string | null = null
const listeners = new Set<Listener>()

function emit(kind: NotificationChangeKind) {
  for (const listener of listeners) listener(kind)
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
  let connectedBefore = false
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
        console.error('Notification session refresh failed')
      })
      .finally(() => {
        refreshing = false
      })
  }

  current.on('connect', () => {
    // Anything that changed while disconnected was missed: refetch.
    if (connectedBefore) emit('resync')
    connectedBefore = true
  })
  current.on('notifications:changed', (payload: { kind?: unknown }) => {
    const kind = payload?.kind
    emit(kind === 'created' || kind === 'read' ? kind : 'resync')
  })
  current.on('connect_error', (error: Error) => {
    if (error.message === 'Unauthorized') reauthenticate()
    else if (closedForMaintenance(error)) leaveForMaintenance()
  })
  current.on('disconnect', (reason) => {
    // The server drops sockets whose token expired or session changed.
    if (reason === 'io server disconnect') reauthenticate()
  })
  current.connect()
}

/** Subscribes to live "your notifications changed" signals for this user. */
export function subscribeNotificationChanges(token: string, listener: Listener) {
  if (activeToken !== token) {
    disconnectSocket()
    open(token)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) disconnectSocket()
  }
}
