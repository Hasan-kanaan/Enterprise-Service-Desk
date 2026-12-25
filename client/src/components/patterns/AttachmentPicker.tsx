import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentProps, DragEvent, MutableRefObject, ReactNode, RefObject } from 'react'
import { CloudUpload, FileText, X } from 'lucide-react'
import { keepValidFiles } from '@/lib/keep-valid-files'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function HiddenFileInput({
  inputRef,
  onFiles,
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'hidden' | 'onChange' | 'ref'> & {
  inputRef: RefObject<HTMLInputElement | null>
  onFiles: (files: File[]) => void
}) {
  return (
    <input
      {...props}
      ref={inputRef}
      type="file"
      hidden
      tabIndex={-1}
      onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) onFiles(files)
      }}
    />
  )
}

export function AttachmentPicker({
  label,
  hideLabel = false,
  optional = false,
  caption,
  accept,
  multiple = true,
  disabled = false,
  files,
  onFilesChange,
  onSelect,
  validate,
  openRef,
  listLabel = 'Selected files',
  className,
  children,
}: {
  label: string
  hideLabel?: boolean
  optional?: boolean
  caption: ReactNode
  accept: string
  multiple?: boolean
  disabled?: boolean
  files?: File[]
  onFilesChange?: (files: File[]) => void
  onSelect?: (added: File[]) => void
  validate?: (next: File[], added: File[]) => string | null
  openRef?: MutableRefObject<(() => void) | null>
  listLabel?: string
  className?: string
  children?: ReactNode
}) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')

  const open = () => {
    if (!disabled) inputRef.current?.click()
  }

  useEffect(() => {
    if (!openRef) return
    openRef.current = open
    return () => {
      openRef.current = null
    }
  })

  const take = (picked: File[]) => {
    if (disabled || picked.length === 0) return
    const added = multiple ? picked : picked.slice(0, 1)
    if (onSelect) {
      setError('')
      onSelect(added)
      return
    }
    const { kept, problem } = keepValidFiles(multiple ? (files ?? []) : [], added, validate)
    setError(problem ?? '')
    onFilesChange?.(kept)
  }

  const remove = (index: number) => {
    onFilesChange?.((files ?? []).filter((_, i) => i !== index))
    setError('')
  }

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      data-slot="attachment-picker"
      className={cn('grid min-w-0 gap-2', className)}
    >
      <div className={cn('flex items-center gap-1', hideLabel && 'sr-only')}>
        <span id={`${id}-label`} className="text-label text-foreground">
          {label}
        </span>
        {optional && <span className="text-caption text-subtle-foreground">Optional</span>}
      </div>
      <button
        type="button"
        disabled={disabled}
        aria-describedby={files ? `${id}-status` : undefined}
        onClick={open}
        onDragEnter={(event) => {
          if (!hasFiles(event) || disabled) return
          event.preventDefault()
          dragDepth.current += 1
          setDragging(true)
        }}
        onDragOver={(event) => {
          if (!hasFiles(event) || disabled) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          dragDepth.current = 0
          setDragging(false)
          take(Array.from(event.dataTransfer.files))
        }}
        className={cn(
          'flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-[10px] border border-dashed border-input bg-surface-2 px-4 py-3.5 text-left transition-colors outline-none hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-input',
          dragging && 'border-primary bg-primary-soft',
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary">
          <CloudUpload className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="text-body font-medium text-foreground">
            {dragging ? (
              'Drop to add the files'
            ) : (
              <>
                Drop {multiple ? 'files' : 'a file'} here or{' '}
                <span className="text-primary">{multiple ? 'choose files' : 'choose a file'}</span>
              </>
            )}
          </span>
          <span className="text-caption text-subtle-foreground">
            {caption}
          </span>
        </span>
      </button>
      <HiddenFileInput
        inputRef={inputRef}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        onFiles={take}
      />
      {error && (
        <p role="alert" className="m-0 text-small text-danger [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      {files && (
        <>
          <span id={`${id}-status`} role="status" className="sr-only">
            {files.length === 0
              ? multiple
                ? 'No files selected'
                : 'No file selected'
              : `${files.length} ${files.length === 1 ? 'file' : 'files'} selected: ${files.map((file) => file.name).join(', ')}`}
          </span>
          {files.length > 0 && (
            <ul
              aria-label={listLabel}
              className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[10px] border border-border p-0"
            >
              {files.map((file, index) => (
                <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex min-w-0 items-center gap-3 py-1 pr-1 pl-3">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-small font-medium text-foreground">{file.name}</span>
                    <span className="text-caption text-subtle-foreground">{sizeLabel(file.size)}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-touch"
                    type="button"
                    disabled={disabled}
                    aria-label={`Remove ${file.name}`}
                    title="Remove"
                    onClick={() => remove(index)}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {children}
    </div>
  )
}
