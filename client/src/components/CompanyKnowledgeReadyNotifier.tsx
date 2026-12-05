import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { getCompanyKnowledgeDocument } from '@/services/company-knowledge.service'
import { subscribeCompanyKnowledgeStatus } from '@/services/company-knowledge-status.socket'
import '@/company-knowledge.css'

export function CompanyKnowledgeReadyNotifier() {
  const token = useAppSelector((state) => state.auth.accessToken)
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  const announced = useRef(new Set<string>())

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

        const id = `company-knowledge-${key}`
        const show = (title: string | null) =>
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
                {event === 'ready'
                  ? title
                    ? `“${title}” is ready for review`
                    : 'A document is ready for review'
                  : title
                    ? `“${title}” is now published`
                    : 'A document is now published'}
              </strong>
              <span>Click to open Company knowledge.</span>
            </button>,
            { id, duration: 15_000 },
          )

        getCompanyKnowledgeDocument(status.documentId)
          .then((document) => show(document.title))
          .catch(() => show(null))
      },
    })
  }, [token])

  return null
}
