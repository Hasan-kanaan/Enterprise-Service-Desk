import { useEffect, useRef } from 'react'
import { useAppSelector } from '@/hooks/storeHooks'
import {
  subscribeNotificationChanges,
  type NotificationChangeKind,
} from '@/services/notifications.socket'

/** Calls `onChange` whenever the signed-in user's notifications change. */
export function useNotificationChanges(
  onChange: (kind: NotificationChangeKind) => void,
) {
  const token = useAppSelector((state) => state.auth.accessToken)
  const callback = useRef(onChange)
  useEffect(() => {
    callback.current = onChange
  }, [onChange])
  useEffect(() => {
    if (!token) return
    return subscribeNotificationChanges(token, (kind) => callback.current(kind))
  }, [token])
}
