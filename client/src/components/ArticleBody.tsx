/**
 * Renders article text safely as React elements: blank lines separate
 * paragraphs, and lines starting with "- " or "1. " become lists.
 */
export function ArticleBody({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/)
  return (
    <div className="article-body">
      {blocks.map((block, index) => {
        const lines = block.split('\n').filter((line) => line.trim())
        if (lines.length && lines.every((line) => /^\s*[-*] /.test(line)))
          return (
            <ul key={index}>
              {lines.map((line, i) => <li key={i}>{line.replace(/^\s*[-*] /, '')}</li>)}
            </ul>
          )
        if (lines.length && lines.every((line) => /^\s*\d+[.)] /.test(line)))
          return (
            <ol key={index}>
              {lines.map((line, i) => <li key={i}>{line.replace(/^\s*\d+[.)] /, '')}</li>)}
            </ol>
          )
        return <p key={index}>{block}</p>
      })}
    </div>
  )
}
