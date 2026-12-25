import { Children, isValidElement, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

const allowedElements = [
  'p',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'ul',
  'ol',
  'li',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]

const webLink = /^https?:\/\//i

function safeArticleUrl(url: string) {
  return webLink.test(url.trim()) ? url.trim() : ''
}

const heading = 'm-0 mt-2 text-h2 font-semibold text-foreground first:mt-0'

const components: Components = {
  p: ({ children }) => <p className="m-0">{children}</p>,
  h1: ({ children }) => <h2 className={heading}>{children}</h2>,
  h2: ({ children }) => <h2 className={heading}>{children}</h2>,
  h3: ({ children }) => <h3 className={heading}>{children}</h3>,
  h4: ({ children }) => <h4 className={heading}>{children}</h4>,
  h5: ({ children }) => <h4 className={heading}>{children}</h4>,
  h6: ({ children }) => <h4 className={heading}>{children}</h4>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ href, children }) =>
    href && webLink.test(href) ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-primary underline underline-offset-2"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  ul: ({ children }) => (
    <ul className="m-0 grid list-disc gap-1.5 pl-6 marker:text-muted-foreground">{children}</ul>
  ),
  ol: ({ start, children }) => {
    const items = Children.toArray(children).filter(isValidElement<{ children?: ReactNode }>)
    return (
      <ol role="list" className="m-0 grid list-none gap-3 p-0">
        {items.map((item, index) => (
          <li key={index} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-px inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-caption font-semibold text-primary"
            >
              {(start ?? 1) + index}
            </span>
            <div className="min-w-0 [&>p]:m-0">{item.props.children}</div>
          </li>
        ))}
      </ol>
    )
  },
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-small">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-3 py-2 font-semibold text-foreground">{children}</th>
  ),
  td: ({ children }) => <td className="border-b border-border px-3 py-2 align-top">{children}</td>,
}

export function ArticleBody({ text }: { text: string }) {
  return (
    <div className="article-body grid gap-4 text-[15px] leading-[1.7] text-foreground [overflow-wrap:anywhere]">
      <Markdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        allowedElements={allowedElements}
        unwrapDisallowed
        urlTransform={safeArticleUrl}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  )
}
