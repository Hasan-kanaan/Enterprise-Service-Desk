import { Fragment } from 'react'
import { Link } from 'react-router-dom'

const HELP_LINK = /(^|\s)(\/help\/\d+)(?=$|[\s.,;:!?)])/g

/** Plain message text, with attached help article references (`/help/N`) as links. */
export function MessageText({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(HELP_LINK)) {
    const start = match.index + match[1].length
    parts.push(text.slice(last, start))
    parts.push(
      <Link key={start} to={match[2]}>
        Open article
      </Link>,
    )
    last = start + match[2].length
  }
  parts.push(text.slice(last))
  return (
    <p className="description">
      {parts.map((part, index) => (
        <Fragment key={index}>{part}</Fragment>
      ))}
    </p>
  )
}
