import { Check, Copy } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'

/** Minimal, XSS-safe markdown renderer (builds React elements; never injects HTML). */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const parts = text.split(/```/)
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf('\n')
      const lang = nl > -1 ? part.slice(0, nl).trim() : ''
      const code = nl > -1 ? part.slice(nl + 1) : part
      blocks.push(<CodeBlock key={i} lang={lang} code={code.replace(/\n$/, '')} />)
    } else if (part.trim()) {
      blocks.push(<Fragment key={i}>{renderBlocks(part)}</Fragment>)
    }
  })
  return <div className="md">{blocks}</div>
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked */
    }
  }
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || 'code'}</span>
        <button onClick={copy} aria-label="Copy code">{copied ? <Check size={13} /> : <Copy size={13} />}</button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

function renderBlocks(src: string): ReactNode[] {
  const out: ReactNode[] = []
  const lines = src.split('\n')
  let list: { ordered: boolean; items: string[] } | null = null
  let para: string[] = []
  const flushPara = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(' '))}</p>)
    para = []
  }
  const flushList = () => {
    if (!list) return
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>)
    out.push(list.ordered ? <ol key={out.length}>{items}</ol> : <ul key={out.length}>{items}</ul>)
    list = null
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (!line.trim()) {
      flushPara(); flushList()
    } else if (heading) {
      flushPara(); flushList()
      const level = Math.min(heading[1].length + 2, 6)
      const Tag = `h${level}` as 'h3'
      out.push(<Tag key={out.length}>{inline(heading[2])}</Tag>)
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flushPara(); flushList()
      out.push(<hr key={out.length} />)
    } else if (bullet || numbered) {
      flushPara()
      const ordered = Boolean(numbered)
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] } }
      list.items.push((bullet || numbered)![1])
    } else if (line.startsWith('> ')) {
      flushPara(); flushList()
      out.push(<blockquote key={out.length}>{inline(line.slice(2))}</blockquote>)
    } else {
      flushList()
      para.push(line)
    }
  }
  flushPara(); flushList()
  return out
}

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('`')) nodes.push(<code key={m.index}>{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('**')) nodes.push(<strong key={m.index}>{tok.slice(2, -2)}</strong>)
    else {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)!
      nodes.push(<a key={m.index} href={href} target="_blank" rel="noreferrer noopener">{label}</a>)
    }
    last = m.index + tok.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}
