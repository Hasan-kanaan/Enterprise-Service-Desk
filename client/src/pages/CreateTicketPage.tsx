import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { PageHeader } from '@/components/patterns/PageHeader'
import {
  saveRequestDraft,
  clearRequestDraft,
  beginRequestAttempt,
} from '@/store/requestDraftSlice'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { TicketForm } from '@/components/TicketForm'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import { createTicket, getTicketOptions } from '@/services/tickets.service'
import type { TicketInput } from '@/types/tickets'
import { HELP_SOLVED_CHANNEL } from '@/services/help.service'
import { Button } from '@/components/ui/button'

export function CreateTicketPage() {
  const dispatch = useAppDispatch()
  const userId = useAppSelector((state) => state.auth.user?.id ?? 0)
  const draft = useAppSelector((state) => state.requestDraft.values)
  const restored = useAppSelector((state) => state.requestDraft.restored)
  // Bumped to remount the form empty when a restored draft is discarded.
  const [formRound, setFormRound] = useState(0)
  const preserveDraft = useCallback(
    (values: TicketInput) => {
      dispatch(
        saveRequestDraft({ ownerId: userId, values: structuredClone(values) }),
      )
    },
    [dispatch, userId],
  )
  const priorKey = useAppSelector((state) => state.requestDraft.requestKey)
  const requestKey = useRef(priorKey ?? crypto.randomUUID())
  const navigate = useNavigate()
  // "Raise a new request" from a declined ticket carries its title over.
  const [params] = useSearchParams()
  const prefilledTitle = (params.get('title') ?? '').slice(0, 200)
  // An article opened from the suggestions solved it in another tab.
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const channel = new BroadcastChannel(HELP_SOLVED_CHANNEL)
    channel.onmessage = () => {
      dispatch(clearRequestDraft(userId))
      toast.success('Glad a help article solved it. Your draft was discarded.')
      navigate('/tickets')
    }
    return () => channel.close()
  }, [dispatch, navigate, userId])
  const options = useResource(getTicketOptions)
  const [error, setError] = useState<unknown>()
  const discardDraft = () => {
    dispatch(clearRequestDraft(userId))
    requestKey.current = crypto.randomUUID()
    setFormRound((round) => round + 1)
  }
  const save = async (input: TicketInput, files: File[] = []) => {
    setError(undefined)
    dispatch(beginRequestAttempt({ ownerId: userId, key: requestKey.current }))
    try {
      const ticket = await createTicket(input, requestKey.current, files)
      dispatch(clearRequestDraft(userId))
      toast.success(`Ticket #${ticket.id} submitted`)
      navigate(`/tickets/${ticket.id}`, { replace: true })
    } catch (failure) {
      setError(failure)
      // The category's form changed meanwhile: load the current questions.
      if (getApiStatus(failure) === 409) options.reload()
      toast.error(
        getApiErrorMessage(
          failure,
          'Could not save the ticket. Please try again.',
        ),
      )
    }
  }
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="New request"
        description="Tell us what’s wrong and who it affects."
      />
      <div className="grid min-w-0 gap-4">
        {options.loading && !options.data ? (
          <div className="max-w-[740px] rounded-xl border border-border bg-card">
            <LoadingState variant="form" label="Loading request options..." />
          </div>
        ) : options.error && !options.data ? (
          <div className="max-w-[740px] rounded-xl border border-border bg-card">
            <ErrorState error={options.error} onRetry={options.reload} />
          </div>
        ) : (
          options.data && (
            <>
              {options.data.categories.length === 0 && (
                <div className="notice warning" role="status">
                  Ticket categories have not been configured yet. Contact your
                  administrator before submitting a request.
                </div>
              )}
              {restored && draft && (
                <div className="notice draft-restored" role="status">
                  <span>
                    We restored your unsent draft. Attachments aren't kept, so
                    add any files again.
                  </span>
                  <Button variant="secondary" type="button" onClick={discardDraft}>
                    Discard draft
                  </Button>
                </div>
              )}
              {priorKey && !error && (
                <p className="notice warning">
                  A submission was previously attempted. Retry with the same
                  content and reselect any original files to confirm it safely.
                </p>
              )}
              {error && (
                <ErrorState
                  error={error}
                  message="We could not confirm submission. Retry the same request to safely confirm submission. If you change its content after submitting, start a new request."
                />
              )}
              <TicketForm
                key={`${userId}-${formRound}`}
                allowAiAssistance
                suggestArticles
                initial={
                  draft ?? {
                    title: prefilledTitle,
                    description: '',
                    categoryId: 0,
                    tagIds: [],
                    formVersionId: null,
                    formAnswers: {},
                    allRegions: false,
                    allDepartments: false,
                    affectedRegionIds: options.data.regions
                      .filter(
                        (item) =>
                          item.id === options.data?.requesterDefaults?.regionId,
                      )
                      .map((item) => item.id),
                    affectedDepartmentIds: options.data.departments
                      .filter(
                        (item) =>
                          item.id ===
                          options.data?.requesterDefaults?.departmentId,
                      )
                      .map((item) => item.id),
                  }
                }
                onDraftChange={preserveDraft}
                allowAttachments
                options={options.data}
                onSave={save}
                onCancel={() => navigate('/tickets')}
                submitLabel="Submit request"
              />
            </>
          )
        )}
      </div>
    </div>
  )
}
