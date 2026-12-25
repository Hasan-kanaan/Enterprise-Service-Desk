import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { CompanyKnowledgeBoundingBox } from '@/types/companyKnowledge'

type Highlight = { left: number; top: number; width: number; height: number }

export function CompanyKnowledgePdfPage({
  document,
  pageNumber,
  boundingBox,
  label,
}: {
  document: PDFDocumentProxy
  pageNumber: number
  boundingBox: CompanyKnowledgeBoundingBox | null
  label: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [error, setError] = useState(false)
  const [rendering, setRendering] = useState(true)

  useEffect(() => {
    let cancelled = false
    let task: { cancel: () => void } | undefined

    void (async () => {
      try {
        const page = await document.getPage(pageNumber)
        const canvas = canvasRef.current
        const container = containerRef.current
        if (cancelled || !canvas || !container) return

        const unscaled = page.getViewport({ scale: 1 })
        const cssScale = Math.max(container.clientWidth, 240) / unscaled.width
        const viewport = page.getViewport({ scale: cssScale })
        const pixelRatio = window.devicePixelRatio || 1
        canvas.width = Math.floor(viewport.width * pixelRatio)
        canvas.height = Math.floor(viewport.height * pixelRatio)
        canvas.style.width = `${viewport.width}px`

        const render = page.render({
          canvas,
          viewport,
          transform:
            pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
        })
        task = render
        await render.promise
        if (cancelled) return

        if (boundingBox) {
          const [viewX0, viewY0, , viewY1] = page.view
          const height = viewY1 - viewY0
          const bottom =
            boundingBox.coordOrigin === 'BOTTOMLEFT'
              ? boundingBox.b
              : height - boundingBox.b
          const top =
            boundingBox.coordOrigin === 'BOTTOMLEFT'
              ? boundingBox.t
              : height - boundingBox.t
          const [x1, y1] = viewport.convertToViewportPoint(
            viewX0 + boundingBox.l,
            viewY0 + bottom,
          ) as [number, number]
          const [x2, y2] = viewport.convertToViewportPoint(
            viewX0 + boundingBox.r,
            viewY0 + top,
          ) as [number, number]
          setHighlight({
            left: (Math.min(x1, x2) / viewport.width) * 100,
            top: (Math.min(y1, y2) / viewport.height) * 100,
            width: (Math.abs(x2 - x1) / viewport.width) * 100,
            height: (Math.abs(y2 - y1) / viewport.height) * 100,
          })
        }
        setRendering(false)
      } catch (renderError) {
        if (cancelled) return
        if ((renderError as { name?: string }).name === 'RenderingCancelledException')
          return
        setError(true)
        setRendering(false)
      }
    })()

    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [document, pageNumber, boundingBox])

  useEffect(() => {
    highlightRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlight])

  return (
    <div className="ck-pdf-page" ref={containerRef}>
      {error ? (
        <p className="quiet-note">Page {pageNumber} could not be displayed.</p>
      ) : (
        <div className="ck-pdf-canvas-wrap">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`Page ${pageNumber} of the original document, showing ${label}`}
          />
          {highlight && (
            <div
              ref={highlightRef}
              className="ck-pdf-highlight"
              style={{
                left: `${highlight.left}%`,
                top: `${highlight.top}%`,
                width: `${highlight.width}%`,
                height: `${highlight.height}%`,
              }}
              aria-hidden="true"
            />
          )}
          {rendering && <p className="quiet-note ck-pdf-loading">Rendering page...</p>}
        </div>
      )}
    </div>
  )
}
