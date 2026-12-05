import { useEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import {
  FileText,
  LoaderCircle,
  TriangleAlert,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  COMPANY_KNOWLEDGE_ACCEPT,
  COMPANY_KNOWLEDGE_BATCH_LIMIT,
  companyKnowledgeFileProblem,
  companyKnowledgeFileKey,
  formatFileSize,
} from '@/company-knowledge-upload'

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
}: {
  uploadFile: (file: File) => Promise<unknown>
  onBatchComplete: (result: CompanyKnowledgeBatchResult) => void
  errorMessage: (error: unknown) => string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [items, setItems] = useState<Item[]>([])
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)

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

  const add = (files: FileList | null | undefined) => {
    if (!files || files.length === 0) return
    setItems((current) => {
      const next = [...current]
      const keys = new Set(current.map((item) => item.key))
      for (const file of Array.from(files)) {
        const key = companyKnowledgeFileKey(file)
        if (keys.has(key)) continue
        keys.add(key)
        const accepted = next.filter((item) => item.state !== 'invalid').length
        const problem =
          companyKnowledgeFileProblem(file) ??
          (accepted >= COMPANY_KNOWLEDGE_BATCH_LIMIT
            ? `Up to ${COMPANY_KNOWLEDGE_BATCH_LIMIT} files can be added at a time.`
            : null)
        next.push({
          key,
          file,
          state: problem ? 'invalid' : 'ready',
          message: problem,
        })
      }
      return next
    })
    if (inputRef.current) inputRef.current.value = ''
  }

  const remove = (key: string) =>
    setItems((current) => current.filter((item) => item.key !== key))

  const openPicker = () => {
    if (!uploading) inputRef.current?.click()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openPicker()
    }
  }

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files') || uploading) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files') || uploading) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (!uploading) add(event.dataTransfer.files)
  }

  const uploadable = items.filter(
    (item) => item.state === 'ready' || item.state === 'failed',
  )

  const uploadAll = async () => {
    if (uploading || uploadable.length === 0) return
    setUploading(true)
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
        await uploadFile(item.file)
        uploaded += 1
        remove(item.key)
      } catch (error) {
        failed += 1
        setState(item.key, 'failed', errorMessage(error))
      }
    }
    setUploading(false)
    onBatchComplete({ uploaded, failed })
  }

  const invalidCount = items.filter((item) => item.state === 'invalid').length
  const position = (key: string) =>
    uploadable.findIndex((item) => item.key === key) + 1

  return (
    <section className="panel ck-upload" aria-labelledby="ck-upload-title">
      <h2 id="ck-upload-title">Add documents</h2>
      <div
        className={`ck-dropzone${dragging ? ' dragging' : ''}${uploading ? ' disabled' : ''}`}
        role="button"
        tabIndex={uploading ? -1 : 0}
        aria-disabled={uploading}
        aria-describedby="ck-upload-rules"
        onClick={openPicker}
        onKeyDown={onKeyDown}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <UploadCloud size={28} aria-hidden="true" />
        <strong>
          {dragging ? 'Drop the documents to add them' : 'Drag and drop documents here'}
        </strong>
        <span>
          or <span className="ck-dropzone-link">choose files</span>
        </span>
        <span id="ck-upload-rules" className="quiet-note">
          PDF, Markdown (.md) or text (.txt) · up to 50 MiB each · up to{' '}
          {COMPANY_KNOWLEDGE_BATCH_LIMIT} at a time
        </span>
        <input
          ref={inputRef}
          type="file"
          accept={COMPANY_KNOWLEDGE_ACCEPT}
          multiple
          hidden
          onChange={(event) => add(event.target.files)}
        />
      </div>

      {items.length > 0 && (
        <>
          <ul className="ck-upload-list" aria-label="Selected documents">
            {items.map((item) => (
              <li key={item.key} className={`ck-upload-item ck-upload-${item.state}`}>
                {item.state === 'uploading' ? (
                  <LoaderCircle
                    size={18}
                    className="company-knowledge-spinner"
                    aria-label="Uploading"
                  />
                ) : item.state === 'invalid' || item.state === 'failed' ? (
                  <TriangleAlert size={18} aria-label="Problem" />
                ) : (
                  <FileText size={18} aria-hidden="true" />
                )}
                <span className="ck-upload-name">
                  <strong>{item.file.name}</strong>
                  <span className="quiet-note">
                    {formatFileSize(item.file.size)}
                    {item.state === 'uploading' &&
                      ` · Uploading ${position(item.key)} of ${uploadable.length}`}
                  </span>
                  {item.message && (
                    <span className="ck-upload-problem">{item.message}</span>
                  )}
                </span>
                <button
                  className="icon-button"
                  type="button"
                  onClick={() => remove(item.key)}
                  disabled={uploading}
                  aria-label={`Remove ${item.file.name}`}
                  title="Remove"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>

          <div className="ck-upload-actions">
            {invalidCount > 0 && (
              <span className="quiet-note">
                {invalidCount === 1
                  ? '1 file will be skipped.'
                  : `${invalidCount} files will be skipped.`}
              </span>
            )}
            <button
              className="button secondary"
              type="button"
              onClick={() => setItems([])}
              disabled={uploading}
            >
              Clear
            </button>
            <button
              className="button primary"
              type="button"
              onClick={() => void uploadAll()}
              disabled={uploading || uploadable.length === 0}
            >
              {uploading ? (
                <LoaderCircle
                  size={15}
                  className="company-knowledge-spinner"
                  aria-hidden="true"
                />
              ) : (
                <Upload size={15} aria-hidden="true" />
              )}
              {uploading
                ? 'Uploading...'
                : `${
                    uploadable.length > 0 &&
                    uploadable.every((item) => item.state === 'failed')
                      ? 'Retry'
                      : 'Upload'
                  } ${uploadable.length === 1 ? '1 file' : `${uploadable.length} files`}`}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
