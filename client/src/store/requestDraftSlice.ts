import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { signedIn, signedOut } from './authSlice'
import type { TicketInput } from '@/types/tickets'

type DraftState = {
  ownerId: number | null
  values: TicketInput | null
  requestKey: string | null
  /** The draft came back from session storage after a refresh. */
  restored: boolean
}
type StoredDraft = Pick<DraftState, 'ownerId' | 'values' | 'requestKey'>

/**
 * Kept in session storage: it survives a refresh but goes when the tab
 * closes, so nothing lingers on a shared computer. Attachments are not kept.
 */
const STORAGE_KEY = 'requestDraft'
const empty: DraftState = {
  ownerId: null,
  values: null,
  requestKey: null,
  restored: false,
}

function readStoredDraft(): DraftState {
  try {
    const stored = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? 'null',
    ) as Partial<StoredDraft> | null
    if (!stored || typeof stored.ownerId !== 'number') return empty
    const values =
      stored.values && typeof stored.values.title === 'string'
        ? stored.values
        : null
    const requestKey =
      typeof stored.requestKey === 'string' ? stored.requestKey : null
    return {
      ownerId: stored.ownerId,
      values,
      requestKey,
      restored: Boolean(
        values &&
          (values.title.trim() || values.description?.trim() || values.categoryId),
      ),
    }
  } catch {
    return empty
  }
}

/** Mirrors the draft into session storage; called on store changes. */
export function persistRequestDraft(state: DraftState) {
  try {
    if (state.ownerId === null || (!state.values && !state.requestKey))
      sessionStorage.removeItem(STORAGE_KEY)
    else
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ownerId: state.ownerId,
          values: state.values,
          requestKey: state.requestKey,
        } satisfies StoredDraft),
      )
  } catch {
    // Storage full or blocked: the in-memory draft still works.
  }
}

const slice = createSlice({
  name: 'requestDraft',
  initialState: readStoredDraft,
  reducers: {
    saveRequestDraft(
      state,
      action: PayloadAction<{ ownerId: number; values: TicketInput }>,
    ) {
      if (state.ownerId === action.payload.ownerId)
        state.values = action.payload.values
    },
    beginRequestAttempt(
      state,
      action: PayloadAction<{ ownerId: number; key: string }>,
    ) {
      if (state.ownerId === action.payload.ownerId)
        state.requestKey = action.payload.key
    },
    clearRequestDraft(state, action: PayloadAction<number>) {
      if (state.ownerId === action.payload) {
        state.values = null
        state.requestKey = null
        state.restored = false
      }
    },
  },
  extraReducers: (builder) =>
    builder
      .addCase(signedOut, () => empty)
      .addCase(signedIn, (state, action) => {
        if (state.ownerId !== action.payload.user.id) {
          state.values = null
          state.requestKey = null
          state.restored = false
        }
        state.ownerId = action.payload.user.id
      }),
})
export const { saveRequestDraft, clearRequestDraft, beginRequestAttempt } =
  slice.actions
export default slice.reducer
