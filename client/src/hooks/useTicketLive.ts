import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppSelector } from '@/hooks/storeHooks'
import {
  reportEditing,
  reportTyping,
  watchTicket,
  type TicketViewer,
} from '@/services/tickets.socket'

const COALESCE_MS = 250
const TYPING_REPEAT_MS = 2500
const EDITING_DELAY_MS = 200
const EDITING_REPEAT_MS = 10_000

/**
 * Keeps a ticket page live. `liveKey` changes after each committed change to
 * the ticket: pass it to `useResource` so data refetches silently in place.
 * `viewers` lists the other support staff on the ticket (empty for employees).
 */
export function useTicketLive(ticketId: number) {
  const token = useAppSelector((state) => state.auth.accessToken)
  const userId = useAppSelector((state) => state.auth.user?.id)
  const [liveKey, setLiveKey] = useState(0)
  const [viewers, setViewers] = useState<TicketViewer[]>([])
  useEffect(() => {
    if (!token) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = watchTicket(token, ticketId, {
      onChange: () => {
        clearTimeout(timer)
        timer = setTimeout(() => setLiveKey((key) => key + 1), COALESCE_MS)
      },
      onPresence: setViewers,
    })
    return () => {
      clearTimeout(timer)
      stop()
      setViewers([])
    }
  }, [token, ticketId])
  return {
    liveKey,
    viewers: viewers.filter((viewer) => viewer.id !== userId),
  }
}

/** Returns a callback to call on every keystroke; it throttles itself. */
export function useTypingSignal(ticketId: number) {
  const last = useRef(0)
  useEffect(
    () => () => {
      if (last.current) reportTyping(ticketId, false)
    },
    [ticketId],
  )
  return useCallback(
    (typing: boolean) => {
      const now = Date.now()
      if (!typing) {
        if (last.current) reportTyping(ticketId, false)
        last.current = 0
        return
      }
      if (now - last.current < TYPING_REPEAT_MS) return
      last.current = now
      reportTyping(ticketId, true)
    },
    [ticketId],
  )
}

export function useEditingSignal(ticketId: number) {
  const [field, setField] = useState<string | null>(null)
  useEffect(() => {
    if (!field) return
    const send = () => reportEditing(ticketId, field)
    const start = setTimeout(send, EDITING_DELAY_MS)
    const repeat = setInterval(send, EDITING_REPEAT_MS)
    return () => {
      clearTimeout(start)
      clearInterval(repeat)
      reportEditing(ticketId, null)
    }
  }, [ticketId, field])
  return setField
}
