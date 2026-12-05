import type { PDFDocumentProxy } from 'pdfjs-dist'

type PdfJs = typeof import('pdfjs-dist')

let pdfJs: Promise<PdfJs> | undefined

function loadPdfJs(): Promise<PdfJs> {
  pdfJs ??= Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]).then(([module, worker]) => {
    module.GlobalWorkerOptions.workerSrc = worker.default
    return module
  })
  return pdfJs
}

export type OpenedCompanyKnowledgePdf = {
  document: PDFDocumentProxy
  destroy: () => Promise<void>
}

export async function openCompanyKnowledgePdf(
  data: ArrayBuffer,
): Promise<OpenedCompanyKnowledgePdf> {
  const pdf = await loadPdfJs()
  const task = pdf.getDocument({ data: new Uint8Array(data.slice(0)) })
  return { document: await task.promise, destroy: () => task.destroy() }
}
