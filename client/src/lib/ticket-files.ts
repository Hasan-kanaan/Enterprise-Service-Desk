export const ticketFileTypes = '.png,.jpg,.jpeg,.webp,.pdf,.txt,.log,.json,.csv,.mp4,.webm'
const contentTypes: Record<string, string[]> = {
  mp4: ['video/mp4'],
  webm: ['video/webm'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  txt: ['text/plain'],
  log: ['text/plain'],
  json: ['application/json'],
  csv: ['text/csv', 'application/vnd.ms-excel'],
}
const MiB = 1024 * 1024
const isVideo = (file: File) => /\.(mp4|webm)$/i.test(file.name)
const unsupported = (file: File) => {
  const types = contentTypes[file.name.split('.').pop()?.toLowerCase() ?? '']
  return (
    !types ||
    (isVideo(file) && !types.includes(file.type)) ||
    (!!file.type &&
      file.type !== 'application/octet-stream' &&
      !types.includes(file.type))
  )
}
export function ticketAttachmentProblem(next: File[]) {
  if (next.length > 5) return 'Choose at most 5 files.'
  const large = next.find((file) => file.size > (isVideo(file) ? 30 : 12) * MiB)
  if (large)
    return `${large.name} is too large. Each file must be at most 12 MiB, or 30 MiB for video.`
  if (next.reduce((sum, file) => sum + file.size, 0) > 60 * MiB)
    return 'Attachments must total at most 60 MiB.'
  const wrongType = next.find(unsupported)
  if (wrongType)
    return `${wrongType.name} is not a supported file type. Use PNG, JPEG, WebP, PDF, TXT, LOG, JSON, CSV, MP4 or WebM.`
  return null
}
