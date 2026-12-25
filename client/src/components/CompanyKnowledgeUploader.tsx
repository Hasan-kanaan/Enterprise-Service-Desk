import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { AttachmentPicker } from '@/components/patterns/AttachmentPicker'
import { RadioCards } from '@/components/patterns/RadioCards'
import { Button } from '@/components/ui/button'
import { getApiStatus } from '@/services/api'
import {
  FileText,
  LoaderCircle,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react'
import {
  COMPANY_KNOWLEDGE_ACCEPT,
  COMPANY_KNOWLEDGE_BATCH_LIMIT,
  companyKnowledgeFileProblem,
  companyKnowledgeFileKey,
  formatFileSize,
} from '@/company-knowledge-upload'
import {
  COMPANY_KNOWLEDGE_DEFAULT_AUDIENCE,
  companyKnowledgeAudiences,
} from '@/company-knowledge-audience'
import type { CompanyKnowledgeAudience } from '@/types/companyKnowledge'

type ItemState = 'ready' | 'invalid' | 'uploading' | 'failed'

type Item = {
  key: string
  file: File
  state: ItemState
  message: string | null
}

export type CompanyKnowledgeBatchResult = {
  uploaded: number
  failed: number
}

export function CompanyKnowledgeUploader({
  uploadFile,
  onBatchComplete,
  errorMessage,
  openRef,
  startHere = false,
}: {
  uploadFile: (file: File, audience: CompanyKnowledgeAudience) => Promise<unknown>
  onBatchComplete: (result: CompanyKnowledgeBatchResult) => void
  errorMessage: (error: unknown) => string
  /** Lets the page's "Upload documents" button open the file picker. */
  openRef?: MutableRefObject<(() => void) | null>
  startHere?: boolean
}) {
  const openPicker = useRef<(() => void) | null>(null)
  const section = useRef<HTMLElement>(null)
  const [items, setItems] = useState<Item[]>([])
  const [uploading, setUploading] = useState(false)
  const [audience, setAudience] = useState(COMPANY_KNOWLEDGE_DEFAULT_AUDIENCE)
  /** Set before the re-render, so a double click can't start a second batch (QA m17). */
  const uploadingNow = useRef(false)
  /** A selection over the batch limit, said once above the list (QA m15). */
  const [tooMany, setTooMany] = useState<number | null>(null)

  useEffect(() => {
    const prevent = (event: globalThis.DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  useEffect(() => {
    if (!openRef) return
    openRef.current = () => openPicker.current?.()
    return () => {
      openRef.current = null
    }
  }, [openRef])

  useEffect(() => {
    if (startHere) section.current?.querySelector('button')?.focus()
  }, [startHere])

  const add = (files: File[]) => {
    if (files.length === 0) return
    const ready = items.filter((item) => item.state !== 'invalid').length
    setTooMany(ready + files.length > COMPANY_KNOWLEDGE_BATCH_LIMIT ? files.length : null)
    setItems((current) => {
      const next = [...current]
      const keys = new Set(current.map((item) => item.key))
      for (const file of files) {
        const key = companyKnowledgeFileKey(file)
        if (keys.has(key)) continue
        const problem = companyKnowledgeFileProblem(file)
        const accepted = next.filter((item) => item.state !== 'invalid').length
        if (!problem && accepted >= COMPANY_KNOWLEDGE_BATCH_LIMIT) continue
        keys.add(key)
        next.push({
          key,
          file,
          state: problem ? 'invalid' : 'ready',
          message: problem,
        })
      }
      return next
    })
  }

  const remove = (key: string) =>
    setItems((current) => current.filter((item) => item.key !== key))

  const uploadable = items.filter(
    (item) => item.state === 'ready' || item.state === 'failed',
  )

  const uploadAll = async () => {
    if (uploadingNow.current || uploadable.length === 0) return
    uploadingNow.current = true
    setUploading(true)
    setTooMany(null)
    let uploaded = 0
    let failed = 0
    const setState = (key: string, state: ItemState, message: string | null) =>
      setItems((current) =>
        current.map((item) =>
          item.key === key ? { ...item, state, message } : item,
        ),
      )
    for (const item of uploadable) {
      setState(item.key, 'uploading', null)
      try {
        await uploadFile(item.file, audience)
        uploaded += 1
        remove(item.key)
      } catch (error) {
        failed += 1
        // A refused file (wrong content, a duplicate) fails the same way
        // every time: it is skipped, not offered for retry.
        const status = getApiStatus(error)
        const refused = status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429
        setState(item.key, refused ? 'invalid' : 'failed', errorMessage(error))
      }
    }
    uploadingNow.current = false
    setUploading(false)
    if (failed === 0) setAudience(COMPANY_KNOWLEDGE_DEFAULT_AUDIENCE)
    onBatchComplete({ uploaded, failed })
  }

  const invalidCount = items.filter((item) => item.state === 'invalid').length
  const position = (key: string) =>
    uploadable.findIndex((item) => item.key === key) + 1

  return (
    <section ref={section} className="grid gap-3" aria-labelledby="ck-upload-title">
      <h2 id="ck-upload-title" className="sr-only">Add documents</h2>
      <AttachmentPicker
        label="Documents"
        hideLabel
        caption={`PDF, Markdown or text · up to 50 MB each · ${COMPANY_KNOWLEDGE_BATCH_LIMIT} at a time`}
        accept={COMPANY_KNOWLEDGE_ACCEPT}
        disabled={uploading}
        onSelect={add}
        openRef={openPicker}
      />

      {tooMany !== null && (
        <p className="m-0 text-small text-danger" role="alert">
          You can upload up to {COMPANY_KNOWLEDGE_BATCH_LIMIT} files at a time; you picked {tooMany}.
          The extra files were not added.
        </p>
      )}
      {items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <ul className="m-0 list-none divide-y divide-border p-0" aria-label="Selected documents">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-3 py-2 pr-2 pl-5">
                {item.state === 'uploading' ? (
                  <LoaderCircle className="size-4 shrink-0 animate-spin text-info" aria-label="Uploading" />
                ) : item.state === 'invalid' || item.state === 'failed' ? (
                  <TriangleAlert className="size-4 shrink-0 text-danger" aria-label="Problem" />
                ) : (
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="grid min-w-0 flex-1">
                  <strong className="truncate text-small font-medium">{item.file.name}</strong>
                  <span className="text-caption text-muted-foreground">
                    {formatFileSize(item.file.size)}
                    {item.state === 'uploading' &&
                      ` · Uploading ${position(item.key)} of ${uploadable.length}`}
                  </span>
                  {item.message && <span className="text-caption text-danger">{item.message}</span>}
                </span>
                <Button
                  variant="ghost"
                  size="icon-touch"
                  type="button"
                  onClick={() => remove(item.key)}
                  disabled={uploading}
                  aria-label={`Remove ${item.file.name}`}
                  title="Remove"
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          <div className="border-t border-border px-5 py-4">
            <RadioCards
              legend="Who may read this?"
              value={audience}
              onChange={setAudience}
              options={companyKnowledgeAudiences}
              disabled={uploading}
              className="lg:grid-cols-3"
            />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border bg-surface-2 px-5 py-3">
            {invalidCount > 0 && (
              <span className="mr-auto text-caption text-muted-foreground">
                {invalidCount === 1
                  ? '1 file will be skipped.'
                  : `${invalidCount} files will be skipped.`}
              </span>
            )}
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                setItems([])
                setAudience(COMPANY_KNOWLEDGE_DEFAULT_AUDIENCE)
                setTooMany(null)
              }}
              disabled={uploading}
            >
              Clear
            </Button>
            <Button type="button" onClick={() => void uploadAll()} disabled={uploading || uploadable.length === 0}>
              {uploading ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
              {uploading
                ? 'Uploading...'
                : `${
                    uploadable.length > 0 &&
                    uploadable.every((item) => item.state === 'failed')
                      ? 'Retry'
                      : 'Upload'
                  } ${uploadable.length === 1 ? '1 file' : uploadable.length ? `${uploadable.length} files` : 'files'}`}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
