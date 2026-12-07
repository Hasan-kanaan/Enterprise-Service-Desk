import { configureStore } from '@reduxjs/toolkit'
import authReducer, { signedIn, signedOut } from '@/store/authSlice'
import { onSessionChange, setAccessToken } from '@/services/api'
import requestDraftReducer, { persistRequestDraft } from './requestDraftSlice'
export const store = configureStore({ reducer: { auth: authReducer, requestDraft: requestDraftReducer } })
store.subscribe(() => setAccessToken(store.getState().auth.accessToken))
let lastDraft = store.getState().requestDraft
store.subscribe(() => {
  const draft = store.getState().requestDraft
  if (draft === lastDraft) return
  lastDraft = draft
  persistRequestDraft(draft)
})
onSessionChange((session) =>
  store.dispatch(session ? signedIn(session) : signedOut()),
)
export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
