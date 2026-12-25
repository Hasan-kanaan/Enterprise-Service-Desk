export const COMPANY_KNOWLEDGE_UPLOAD_LIMIT = 50 * 1024 * 1024

export const COMPANY_KNOWLEDGE_BATCH_LIMIT = 20

export function companyKnowledgeFileKey(file: {
  name: string
  size: number
  lastModified: number
}) {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`
}

export const COMPANY_KNOWLEDGE_ACCEPT =
  '.pdf,.md,.markdown,.txt,application/pdf,text/markdown,text/plain'

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.md', '.markdown', '.txt'])

function extensionOf(name: string) {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

export function companyKnowledgeFileProblem(file: {
  name: string
  size: number
}): string | null {
  if (!ALLOWED_EXTENSIONS.has(extensionOf(file.name)))
    return 'Only PDF, Markdown (.md) and text (.txt) files can be added.'
  if (file.size === 0) return 'This file is empty.'
  if (file.size > COMPANY_KNOWLEDGE_UPLOAD_LIMIT)
    return 'This file is larger than 50 MiB.'
  return null
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
