import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { AuthResponse, AuthUser } from '@/types/auth'
import type { Ending } from '@/services/session-coordinator'

type AuthState = {
  accessToken: string | null
  user: AuthUser | null
  status: 'checking' | 'ready' | 'error' | 'leaving'
  ending: Ending | null
}
const initialState: AuthState = {
  accessToken: null,
  user: null,
  status: 'checking',
  ending: null,
}
const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    signedIn: (state, action: PayloadAction<AuthResponse>) => {
      state.accessToken = action.payload.accessToken
      state.user = action.payload.user
      state.status = 'ready'
      state.ending = null
    },
    profileUpdated: (state, action: PayloadAction<Partial<AuthUser>>) => {
      if (state.user) state.user = { ...state.user, ...action.payload }
    },
    signedOut: (state, action: PayloadAction<Ending | undefined>) => {
      state.accessToken = null
      state.user = null
      state.ending = action.payload ?? 'ended'
      state.status = state.ending === 'leaving' ? 'leaving' : 'ready'
    },
    signInInstead: (state) => {
      state.status = 'ready'
    },
    sessionChecking: (state) => {
      state.status = 'checking'
    },
    sessionRestoreFailed: (state) => {
      state.status = 'error'
    },
  },
})
export const { signedIn, signedOut, signInInstead, sessionChecking, sessionRestoreFailed, profileUpdated } =
  authSlice.actions
export default authSlice.reducer
