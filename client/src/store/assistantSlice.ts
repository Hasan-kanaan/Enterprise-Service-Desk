import { createAsyncThunk, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { signedIn, signedOut } from './authSlice'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import {
  createAssistantConversation,
  deleteAssistantConversation,
  getAssistantConversation,
  listAssistantConversations,
  sendAssistantMessage,
} from '@/services/assistant.service'
import type { AiFeedback } from '@/types/ai-feedback'
import type {
  AssistantConversation,
  AssistantConversationSummary,
  AssistantReplyError,
} from '@/types/assistant'

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'
type PendingSend = { conversationId: string | null; text: string; clientMessageId: string; again?: boolean }

export type AssistantState = {
  ownerId: number | null
  session: number
  open: boolean
  view: 'list' | 'thread'
  conversations: AssistantConversationSummary[]
  listStatus: LoadStatus
  listError: string | null
  currentId: string | null
  current: AssistantConversation | null
  currentStatus: LoadStatus
  currentError: string | null
  sending: PendingSend | null
  retry: PendingSend | null
  sendError: string | null
  replyError: AssistantReplyError | null
}

const initialState: AssistantState = {
  ownerId: null,
  session: 0,
  open: false,
  view: 'list',
  conversations: [],
  listStatus: 'idle',
  listError: null,
  currentId: null,
  current: null,
  currentStatus: 'idle',
  currentError: null,
  sending: null,
  retry: null,
  sendError: null,
  replyError: null,
}

type ThunkConfig = { state: { assistant: AssistantState }; rejectValue: string }

const STALE = 'stale-session'

const summaryOf = ({ id, title, createdAt, lastMessageAt }: AssistantConversationSummary) => ({
  id,
  title,
  createdAt,
  lastMessageAt,
})

const upsertSummary = (state: AssistantState, summary: AssistantConversationSummary) => {
  state.conversations = [summaryOf(summary), ...state.conversations.filter((item) => item.id !== summary.id)].sort(
    (a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt),
  )
}

export const loadAssistantConversations = createAsyncThunk<AssistantConversationSummary[], void, ThunkConfig>(
  'assistant/loadConversations',
  async (_, { getState, rejectWithValue }) => {
    const session = getState().assistant.session
    try {
      const conversations = await listAssistantConversations()
      if (getState().assistant.session !== session) return rejectWithValue(STALE)
      return conversations
    } catch (error) {
      return rejectWithValue(getApiErrorMessage(error, 'Could not load your conversations.'))
    }
  },
)

export const openAssistantConversation = createAsyncThunk<AssistantConversation, string, ThunkConfig>(
  'assistant/openConversation',
  async (id, { getState, rejectWithValue }) => {
    const session = getState().assistant.session
    try {
      const conversation = await getAssistantConversation(id)
      if (getState().assistant.session !== session) return rejectWithValue(STALE)
      return conversation
    } catch (error) {
      return rejectWithValue(
        getApiStatus(error) === 404
          ? 'This conversation no longer exists.'
          : getApiErrorMessage(error, 'Could not load this conversation.'),
      )
    }
  },
)

export const refreshAssistantConversation = createAsyncThunk<AssistantConversation | null, void, ThunkConfig>(
  'assistant/refreshConversation',
  async (_, { getState }) => {
    const { currentId: id, session } = getState().assistant
    if (!id) return null
    try {
      const conversation = await getAssistantConversation(id)
      return getState().assistant.session === session ? conversation : null
    } catch {
      return null
    }
  },
)

export const removeAssistantConversation = createAsyncThunk<string, string, ThunkConfig>(
  'assistant/removeConversation',
  async (id, { rejectWithValue }) => {
    try {
      await deleteAssistantConversation(id)
      return id
    } catch (error) {
      if (getApiStatus(error) === 404) return id
      return rejectWithValue(getApiErrorMessage(error, 'Could not delete this conversation.'))
    }
  },
)

export const sendAssistantText = createAsyncThunk<
  { conversation: AssistantConversation; error: AssistantReplyError | null },
  { text: string; failedMessageId?: string },
  ThunkConfig
>(
  'assistant/send',
  async ({ text, failedMessageId }, { getState, dispatch, rejectWithValue }) => {
    const { currentId, retry, session } = getState().assistant
    const clientMessageId = failedMessageId
      ? failedMessageId
      : retry && retry.text === text && retry.conversationId === currentId ? retry.clientMessageId : crypto.randomUUID()
    let conversationId = currentId
    dispatch(sendStarted({ conversationId, text, clientMessageId, again: !!failedMessageId }))
    try {
      if (!conversationId) {
        const created = await createAssistantConversation()
        if (getState().assistant.session !== session) return rejectWithValue(STALE)
        conversationId = created.id
        dispatch(conversationCreated(created))
      }
      const { error, ...conversation } = await sendAssistantMessage(conversationId, text, clientMessageId)
      if (getState().assistant.session !== session) return rejectWithValue(STALE)
      return { conversation, error: error ?? null }
    } catch (error) {
      return rejectWithValue(getApiErrorMessage(error, 'Your message could not be sent. Try again.'))
    }
  },
  { condition: (_, { getState }) => !getState().assistant.sending },
)

const slice = createSlice({
  name: 'assistant',
  initialState,
  reducers: {
    assistantOpened(state) {
      state.open = true
    },
    assistantClosed(state) {
      state.open = false
    },
    showConversationList(state) {
      state.view = 'list'
    },
    startNewConversation(state) {
      if (state.sending) return
      state.view = 'thread'
      state.currentId = null
      state.current = null
      state.currentStatus = 'ready'
      state.currentError = null
      state.sendError = null
      state.replyError = null
    },
    answerRated(state, { payload }: PayloadAction<{ messageId: string; feedback: AiFeedback | null }>) {
      const answer = state.current?.messages.find((message) => message.id === payload.messageId)
      if (answer) answer.feedback = payload.feedback
    },
    sendStarted(state, action: PayloadAction<PendingSend>) {
      state.sending = action.payload
      state.sendError = null
      state.replyError = null
    },
    conversationCreated(state, action: PayloadAction<AssistantConversationSummary>) {
      upsertSummary(state, action.payload)
      if (state.sending && state.sending.conversationId === null) state.sending.conversationId = action.payload.id
      if (state.currentId === null && state.view === 'thread') {
        state.currentId = action.payload.id
        state.current = { ...action.payload, messages: [], drafts: [] }
      }
    },
  },
  extraReducers: (builder) =>
    builder
      .addCase(signedOut, (state) => ({ ...initialState, session: state.session + 1 }))
      .addCase(signedIn, (state, action) =>
        state.ownerId === action.payload.user.id
          ? state
          : { ...initialState, ownerId: action.payload.user.id, session: state.session + 1 },
      )
      .addCase(loadAssistantConversations.pending, (state) => {
        state.listStatus = 'loading'
        state.listError = null
      })
      .addCase(loadAssistantConversations.fulfilled, (state, action) => {
        state.listStatus = 'ready'
        state.conversations = action.payload.map(summaryOf)
      })
      .addCase(loadAssistantConversations.rejected, (state, action) => {
        if (action.payload === STALE) return
        state.listStatus = 'error'
        state.listError = action.payload ?? 'Could not load your conversations.'
      })
      .addCase(openAssistantConversation.pending, (state, action) => {
        state.view = 'thread'
        if (state.currentId !== action.meta.arg) {
          state.current = null
          state.sendError = null
          state.replyError = null
        }
        state.currentId = action.meta.arg
        state.currentStatus = 'loading'
        state.currentError = null
      })
      .addCase(openAssistantConversation.fulfilled, (state, action) => {
        if (state.currentId !== action.meta.arg) return
        state.current = action.payload
        state.currentStatus = 'ready'
      })
      .addCase(openAssistantConversation.rejected, (state, action) => {
        if (action.payload === STALE || state.currentId !== action.meta.arg) return
        state.currentStatus = 'error'
        state.currentError = action.payload ?? 'Could not load this conversation.'
        if (action.payload === 'This conversation no longer exists.')
          state.conversations = state.conversations.filter((item) => item.id !== action.meta.arg)
      })
      .addCase(refreshAssistantConversation.fulfilled, (state, action) => {
        if (!action.payload || action.payload.id !== state.currentId) return
        state.current = action.payload
        upsertSummary(state, action.payload)
      })
      .addCase(removeAssistantConversation.fulfilled, (state, action) => {
        state.conversations = state.conversations.filter((item) => item.id !== action.payload)
        if (state.currentId === action.payload) {
          state.currentId = null
          state.current = null
          state.view = 'list'
        }
      })
      .addCase(sendAssistantText.fulfilled, (state, action) => {
        const { conversation, error } = action.payload
        state.sending = null
        state.retry = null
        state.replyError = error
        upsertSummary(state, conversation)
        if (state.currentId === conversation.id) {
          state.current = conversation
          state.currentStatus = 'ready'
        }
      })
      .addCase(sendAssistantText.rejected, (state, action) => {
        if (action.meta.condition || action.payload === STALE) return
        if (state.sending) state.retry = state.sending
        state.sending = null
        state.sendError = action.payload ?? 'Your message could not be sent. Try again.'
      }),
})

const { sendStarted, conversationCreated } = slice.actions
export const { answerRated, assistantOpened, assistantClosed, showConversationList, startNewConversation } = slice.actions
export default slice.reducer
