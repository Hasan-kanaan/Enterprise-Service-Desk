import { configureStore } from '@reduxjs/toolkit'
import authReducer, { signedIn, signedOut } from '@/store/authSlice'
import { onSessionChange, setAccessToken } from '@/services/api'
import { clearSessionCaches } from '@/lib/session-cache'
import { forgetPerson, lastPerson, rememberPerson } from '@/lib/return-page'
import requestDraftReducer, { persistRequestDraft } from './requestDraftSlice'
import assistantReducer from './assistantSlice'
export const store = configureStore({ reducer: { auth: authReducer, requestDraft: requestDraftReducer, assistant: assistantReducer } })
store.subscribe(() => setAccessToken(store.getState().auth.accessToken))
let lastDraft = store.getState().requestDraft
store.subscribe(() => {
  const draft = store.getState().requestDraft
  if (draft === lastDraft) return
  lastDraft = draft
  persistRequestDraft(draft)
})
onSessionChange((session, ending) => {
  if (session) {
    if (lastPerson() !== session.user.id) clearSessionCaches()
    rememberPerson(session.user.id)
    store.dispatch(signedIn(session))
    return
  }
  clearSessionCaches()
  if (ending !== 'ended') forgetPerson()
  store.dispatch(signedOut(ending))
})
export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
