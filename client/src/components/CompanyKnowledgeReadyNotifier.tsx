import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { getCompanyKnowledgeDocument } from '@/services/company-knowledge.service'
import { subscribeCompanyKnowledgeStatus } from '@/services/company-knowledge-status.socket'
import '@/company-knowledge.css'

const GROUP_MS = 15_000

export function CompanyKnowledgeReadyNotifier() {
  const token = useAppSelector((state) => state.auth.accessToken)
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  const announced = useRef(new Set<string>())
  const groups = useRef({ ready: { count: 0, at: 0 }, published: { count: 0, at: 0 } })

  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])

  useEffect(() => {
    if (!token) return
    return subscribeCompanyKnowledgeStatus(token, {
      onConnected: () => {},
      onStatus: (status) => {
        const event =
          status.status === 'READY_FOR_REVIEW'
            ? 'ready'
            : status.status === 'PUBLISHED' && status.searchIndexStatus === 'READY'
              ? 'published'
              : null
        if (!event) return
        const key = `${event}-${status.versionId}`
        if (announced.current.has(key)) return
        announced.current.add(key)

        const id = `company-knowledge-${event}`
        const now = Date.now()
        const group = groups.current[event]
        group.count = now - group.at < GROUP_MS ? group.count + 1 : 1
        group.at = now
        const position = group.count
        const show = (title: string | null) => {
          if (position !== group.count) return
          toast.success(
            <button
              type="button"
              className="ck-toast-link"
              onClick={() => {
                toast.dismiss(id)
                navigateRef.current('/admin/company-knowledge')
              }}
            >
              <strong>
                {position > 1
                  ? `${position} documents are ${event === 'ready' ? 'ready for review' : 'now published'}`
                  : event === 'ready'
                  ? title
                    ? `“${title}” is ready for review`
                    : 'A document is ready for review'
                  : title
                    ? `“${title}” is now published`
                    : 'A document is now published'}
              </strong>
              <span>Click to open Company knowledge.</span>
            </button>,
            { id, duration: GROUP_MS },
          )
        }

        getCompanyKnowledgeDocument(status.documentId)
          .then((document) => show(document.title))
          .catch(() => show(null))
      },
    })
  }, [token])

  return null
}
