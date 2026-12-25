import { Check, ChevronDown, ChevronUp, Copy, Download } from 'lucide-react'
import { Fragment, useEffect, useId, useMemo, useState } from 'react'
import '../views/chat-ui.css' // code colours, tables, math, diagrams, charts (+ the AI Chat layout)

/**
 * XSS-safe Markdown renderer: builds React elements and never injects model text as HTML. Supports headings, bold,
 * italic, strikethrough, inline code, links (and bare URLs), images, ordered / unordered / task lists, block quotes
 * and callouts, tables, horizontal rules, fenced code with syntax colours (copy + download), LaTeX math ($…$,
 * $$…$$, \(…\), \[…\]) via KaTeX, ```mermaid diagrams and ```chart blocks (JSON → SVG bar / line chart).
 * KaTeX and Mermaid load only when an answer actually contains math or a diagram; both run in safe modes.
 * `streaming` renders diagrams and charts as code until the answer is complete.
 */
export function Markdown({ text, streaming = false }) {
  const blocks = useMemo(() => splitFences(String(text || '')), [text])
  return (
    <div className="md">
      {blocks.map((b, i) =>
        b.fence ? (
          <Fence key={i} lang={b.lang} code={b.code} streaming={streaming && i === blocks.length - 1} />
        ) : (
          <Fragment key={i}>{renderBlocks(b.text)}</Fragment>
        ),
      )}
    </div>
  )
}

function splitFences(src) {
  const out = []
  // an unclosed fence (still streaming) runs to the end of the text
  const re = /^([ \t]*)(`{3,}|~{3,})[ \t]*([\w#+.-]*)[^\n]*\n([\s\S]*?)(?:(?:^|\n)[ \t]*\2[ \t]*(?=\n|$)|$(?![\s\S]))/gm
  let last = 0
  let m
  while ((m = re.exec(src))) {
    if (m.index > last) out.push({ text: src.slice(last, m.index) })
    out.push({ fence: true, lang: m[3].toLowerCase(), code: m[4] })
    last = re.lastIndex
    if (m[0].length === 0) re.lastIndex++
  }
  if (last < src.length) out.push({ text: src.slice(last) })
  return out.filter((b) => b.fence || b.text.trim())
}

function Fence({ lang, code, streaming }) {
  if (!streaming && lang === 'mermaid') return <Mermaid code={code} />
  if (!streaming && lang === 'chart') return <ChartBlock code={code} />
  if (lang === 'math' || lang === 'latex' || lang === 'tex') return <MathBlock tex={code} display />
  return <CodeBlock lang={lang} code={code.replace(/\n$/, '')} />
}

// ------------------------------------------------------------------ code
const EXT = {
  python: 'py',
  py: 'py',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cs: 'cs',
  csharp: 'cs',
  go: 'go',
  rust: 'rs',
  php: 'php',
  ruby: 'rb',
  html: 'html',
  css: 'css',
  sql: 'sql',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  powershell: 'ps1',
  json: 'json',
  yaml: 'yml',
  yml: 'yml',
  xml: 'xml',
  markdown: 'md',
  md: 'md',
  kotlin: 'kt',
  swift: 'swift',
  dockerfile: 'Dockerfile',
  r: 'r',
  dart: 'dart',
  scala: 'scala',
}
const KEYWORDS = new Set(
  `abstract and as assert async await break case catch class const continue def default del delete do elif else enum
  except export extends false final finally for from func function global if impl implements import in instanceof
  interface is lambda let match mod module mut namespace new nil none not null or package pass private protected
  pub public raise return self static struct super switch this throw throws trait true try type typeof undefined
  union unsafe use using var void volatile where while with yield None True False int float str bool char double
  long short string boolean select insert update delete from where join left right inner outer on group by order
  having limit values into create table drop alter primary key foreign references index view distinct union all
  echo fi then esac done`.split(/\s+/),
)
const HASH_COMMENT = new Set([
  'python',
  'py',
  'bash',
  'sh',
  'shell',
  'yaml',
  'yml',
  'ruby',
  'r',
  'dockerfile',
  'powershell',
  'toml',
])

/** Tokenise code into coloured spans (comments, strings, numbers, keywords, function names). */
export function highlight(code, lang) {
  if (code.length > 60000) return [code]
  const comment = HASH_COMMENT.has(lang)
    ? String.raw`#[^\n]*`
    : lang === 'sql'
      ? String.raw`--[^\n]*|\/\*[\s\S]*?\*\/`
      : lang === 'html' || lang === 'xml'
        ? String.raw`<!--[\s\S]*?-->`
        : String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`
  const re = new RegExp(
    `(${comment})|("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|(\\b\\d[\\d_.]*(?:e[+-]?\\d+)?\\b)|([A-Za-z_$][\\w$]*)(?=\\s*\\()|([A-Za-z_$][\\w$]*)`,
    'g',
  )
  const out = []
  let last = 0
  let m
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index))
    const [tok, c, s, n, f, w] = m
    const k = out.length
    if (c)
      out.push(
        <span key={k} className="tok-c">
          {tok}
        </span>,
      )
    else if (s)
      out.push(
        <span key={k} className="tok-s">
          {tok}
        </span>,
      )
    else if (n)
      out.push(
        <span key={k} className="tok-n">
          {tok}
        </span>,
      )
    else if (f && !KEYWORDS.has(f))
      out.push(
        <span key={k} className="tok-f">
          {tok}
        </span>,
      )
    else if ((f || w) && KEYWORDS.has(f || w))
      out.push(
        <span key={k} className="tok-k">
          {tok}
        </span>,
      )
    else out.push(tok)
    last = m.index + tok.length
  }
  if (last < code.length) out.push(code.slice(last))
  return out
}

function CodeBlock({ lang, code }) {
  const [copied, setCopied] = useState(false)
  const lines = code.split('\n').length
  const [open, setOpen] = useState(lines <= 40)
  const tokens = useMemo(() => highlight(code, lang), [code, lang])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked */
    }
  }
  const save = () => {
    const ext = EXT[lang] || 'txt'
    const name = ext === 'Dockerfile' ? ext : `snippet.${ext}`
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className={`code-block ${open ? '' : 'folded'}`}>
      <div className="code-head">
        <span>{lang || 'code'}</span>
        <small>{lines} lines</small>
        <button onClick={save} aria-label="Download code" title="Download">
          <Download size={13} />
        </button>
        <button onClick={copy} aria-label="Copy code" title="Copy">
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre>
        <code>{tokens}</code>
      </pre>
      {lines > 40 && (
        <button className="code-fold" onClick={() => setOpen(!open)}>
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {open ? 'Show less' : `Show all ${lines} lines`}
        </button>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ math (KaTeX, loaded on demand)
let katexLoad = null
function loadKatex() {
  katexLoad ||= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default || m)
  return katexLoad
}
function MathBlock({ tex, display = false }) {
  const [html, setHtml] = useState(null)
  useEffect(() => {
    let live = true
    loadKatex()
      .then((katex) => {
        // trust:false blocks \href / \url / \includegraphics; output is KaTeX's own escaped markup
        const out = katex.renderToString(tex, {
          displayMode: display,
          throwOnError: false,
          trust: false,
          strict: 'ignore',
        })
        if (live) setHtml(out)
      })
      .catch(() => live && setHtml(''))
    return () => {
      live = false
    }
  }, [tex, display])
  const Tag = display ? 'div' : 'span'
  if (!html) return <Tag className={display ? 'math-block raw' : 'math-inline raw'}>{tex}</Tag>
  return <Tag className={display ? 'math-block' : 'math-inline'} dangerouslySetInnerHTML={{ __html: html }} />
}

// ------------------------------------------------------------------ mermaid diagrams (loaded on demand)
let mermaidLoad = null
function Mermaid({ code }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [svg, setSvg] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    const dark = document.documentElement.getAttribute('data-theme') === 'dark'
    mermaidLoad ||= import('mermaid').then((m) => m.default || m)
    mermaidLoad
      .then(async (mermaid) => {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' })
        const { svg: out } = await mermaid.render(`mmd${id}${Date.now()}`, code)
        if (live) setSvg(out)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [code, id])
  if (failed) return <CodeBlock lang="mermaid" code={code} />
  if (!svg) return <div className="diagram loading">Drawing the diagram…</div>
  // securityLevel 'strict' makes Mermaid sanitise labels and disables click handlers / scripts in the SVG
  return <div className="diagram" role="img" aria-label="Diagram" dangerouslySetInnerHTML={{ __html: svg }} />
}

// ------------------------------------------------------------------ charts (```chart JSON → SVG)
const PALETTE = ['#4285f4', '#ea4335', '#fbbc05', '#34a853', '#8b5cf6', '#06b6d4']
export function parseChart(code) {
  const spec = JSON.parse(code)
  const labels = (spec.labels || []).map(String).slice(0, 40)
  const series = (spec.series || [])
    .slice(0, 6)
    .map((s) => ({ name: String(s.name ?? ''), values: (s.values || []).slice(0, labels.length).map(Number) }))
    .filter((s) => s.values.length && s.values.every(Number.isFinite))
  if (!labels.length || !series.length) throw new Error('empty chart')
  return { type: spec.type === 'line' ? 'line' : 'bar', title: String(spec.title || ''), labels, series }
}
function ChartBlock({ code }) {
  let chart
  try {
    chart = parseChart(code)
  } catch {
    return <CodeBlock lang="json" code={code} />
  }
  return <Chart {...chart} />
}
function Chart({ type, title, labels, series }) {
  const [hover, setHover] = useState(null)
  const W = 640
  const H = 280
  const pad = { l: 48, r: 12, t: 16, b: 46 }
  const all = series.flatMap((s) => s.values)
  const max = Math.max(0, ...all)
  const min = Math.min(0, ...all)
  const span = max - min || 1
  const x0 = pad.l
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const y = (v) => pad.t + ih - ((v - min) / span) * ih
  const step = iw / labels.length
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + f * span)
  const fmt = (v) => (Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+v.toFixed(2)}`)
  const bw = Math.max(3, (step * 0.72) / series.length)
  return (
    <figure className="md-chart">
      {title && <figcaption>{title}</figcaption>}
      <div className="md-chart-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title || 'Chart'} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={x0} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
              <text x={x0 - 6} y={y(t) + 4} textAnchor="end" className="axis">
                {fmt(t)}
              </text>
            </g>
          ))}
          {labels.map((l, i) => (
            <text key={l + i} x={x0 + step * i + step / 2} y={H - pad.b + 16} textAnchor="middle" className="axis">
              {l.length > 10 ? `${l.slice(0, 9)}…` : l}
            </text>
          ))}
          {type === 'bar'
            ? series.map((s, si) =>
                s.values.map((v, i) => (
                  <rect
                    key={`${si}-${i}`}
                    x={x0 + step * i + step * 0.14 + bw * si}
                    y={Math.min(y(v), y(0))}
                    width={bw - 1}
                    height={Math.max(1, Math.abs(y(v) - y(0)))}
                    rx="3"
                    fill={PALETTE[si % PALETTE.length]}
                    onMouseEnter={() => setHover({ i, si })}
                  />
                )),
              )
            : series.map((s, si) => (
                <g key={si}>
                  <polyline
                    fill="none"
                    stroke={PALETTE[si % PALETTE.length]}
                    strokeWidth="2.5"
                    points={s.values.map((v, i) => `${x0 + step * i + step / 2},${y(v)}`).join(' ')}
                  />
                  {s.values.map((v, i) => (
                    <circle
                      key={i}
                      cx={x0 + step * i + step / 2}
                      cy={y(v)}
                      r="4"
                      fill={PALETTE[si % PALETTE.length]}
                      onMouseEnter={() => setHover({ i, si })}
                    />
                  ))}
                </g>
              ))}
        </svg>
      </div>
      <div className="md-chart-legend">
        {series.map((s, si) => (
          <span key={si}>
            <i style={{ background: PALETTE[si % PALETTE.length] }} /> {s.name || `Series ${si + 1}`}
          </span>
        ))}
        {hover && (
          <b className="md-chart-tip">
            {labels[hover.i]} · {series[hover.si].name || `Series ${hover.si + 1}`}:{' '}
            {series[hover.si].values[hover.i].toLocaleString()}
          </b>
        )}
      </div>
    </figure>
  )
}

// ------------------------------------------------------------------ blocks
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .replace(/\\\|/g, '\u0000') // escaped pipes stay inside the cell
    .split('|')
    .map((c) => c.trim().replace(/\u0000/g, '|'))

function renderBlocks(src) {
  const out = []
  const lines = src.split('\n')
  let list = null
  let para = []
  let quote = null
  const flushPara = () => {
    if (para.length) {
      const video = para.length === 1 && videoOf(para[0])
      out.push(video ? <Video key={out.length} {...video} /> : <p key={out.length}>{inline(para.join('\n'))}</p>)
    }
    para = []
  }
  const flushList = () => {
    if (!list) return
    // all levels share one list element, so every level keeps its own numbers: bullets under a step never count
    const counts = []
    for (const it of list.items) {
      if (counts.length > it.depth + 1) counts.length = it.depth + 1
      if (it.number != null) it.value = counts[it.depth] = counts[it.depth] == null ? it.number : counts[it.depth] + 1
    }
    const items = list.items.map((it, i) => {
      const task = /^\[([ xX])\]\s+(.*)$/.exec(it.text)
      return (
        <li
          key={i}
          value={list.ordered ? it.value : undefined}
          style={list.ordered && it.number == null ? { listStyleType: 'disc' } : undefined}
          className={`${it.depth ? `depth-${Math.min(it.depth, 3)}` : ''} ${task ? 'task' : ''}`.trim() || undefined}
        >
          {task ? (
            <>
              <input
                type="checkbox"
                checked={task[1] !== ' '}
                readOnly
                aria-label={task[1] !== ' ' ? 'Done' : 'To do'}
              />{' '}
              {inline(task[2])}
            </>
          ) : (
            inline(it.text)
          )}
        </li>
      )
    })
    out.push(
      list.ordered ? (
        <ol key={out.length} start={list.start}>
          {items}
        </ol>
      ) : (
        <ul key={out.length}>{items}</ul>
      ),
    )
    list = null
  }
  const flushQuote = () => {
    if (!quote) return
    const body = quote.join('\n')
    const kind = /^\s*(?:\*\*)?\s*(⚠️|warning|caution|danger|important)/i.test(body)
      ? 'warn'
      : /^\s*(?:\*\*)?\s*(💡|ℹ️|note|tip|info)/i.test(body)
        ? 'note'
        : ''
    out.push(
      <blockquote key={out.length} className={kind || undefined}>
        {renderBlocks(body)}
      </blockquote>,
    )
    quote = null
  }
  const flushAll = () => {
    flushPara()
    flushList()
    flushQuote()
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '')
    if (quote && !line.startsWith('>')) flushQuote()
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    const bullet = /^(\s*)[-*•+]\s+(.*)$/.exec(line)
    const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line)
    if (!line.trim()) {
      flushPara()
      flushList()
    } else if (line.startsWith('>')) {
      flushPara()
      flushList()
      ;(quote ||= []).push(line.replace(/^>\s?/, ''))
    } else if (/^\s*\$\$/.test(line)) {
      // display math: $$ … $$ on one or several lines
      flushAll()
      let tex = line.trim().slice(2)
      if (tex.endsWith('$$') && tex.length > 2) tex = tex.slice(0, -2)
      else {
        while (i + 1 < lines.length && !lines[i + 1].includes('$$')) tex += '\n' + lines[++i]
        if (i + 1 < lines.length) tex += '\n' + lines[++i].replace(/\$\$.*$/, '')
      }
      out.push(<MathBlock key={out.length} tex={tex.trim()} display />)
    } else if (/^\s*\\\[/.test(line)) {
      flushAll()
      let tex = line.trim().slice(2)
      while (!tex.includes('\\]') && i + 1 < lines.length) tex += '\n' + lines[++i]
      out.push(<MathBlock key={out.length} tex={tex.replace(/\\\][\s\S]*$/, '').trim()} display />)
    } else if (heading) {
      flushAll()
      const level = Math.min(heading[1].length + 2, 6)
      const Tag = `h${level}`
      out.push(<Tag key={out.length}>{inline(heading[2])}</Tag>)
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flushAll()
      out.push(<hr key={out.length} />)
    } else if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && cells(line).length > 1) {
      flushAll()
      const head = cells(line)
      const align = cells(lines[i + 1]).map((c) =>
        c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : undefined,
      )
      i += 1
      const rows = []
      while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) rows.push(cells(lines[++i]))
      out.push(
        <div key={out.length} className="md-table">
          <table>
            <thead>
              <tr>
                {head.map((h, j) => (
                  <th key={j} style={align[j] ? { textAlign: align[j] } : undefined}>
                    {inline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {head.map((_, j) => (
                    <td key={j} style={align[j] ? { textAlign: align[j] } : undefined}>
                      {inline(r[j] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    } else if (bullet || numbered) {
      flushPara()
      const ordered = Boolean(numbered)
      const depth = Math.floor((bullet || numbered)[1].replace(/\t/g, '  ').length / 2)
      if (!list || (list.ordered !== ordered && depth === 0)) {
        flushList()
        list = { ordered, items: [], start: numbered ? Number(numbered[2]) : undefined }
      }
      list.items.push({ text: bullet ? bullet[2] : numbered[3], depth, number: numbered ? Number(numbered[2]) : null })
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1].text += ' ' + line.trim() // wrapped list item
    } else {
      flushList()
      para.push(line)
    }
  }
  flushAll()
  return out
}

// ------------------------------------------------------------------ inline
// Lookbehind keeps "2*3*4" and "$5 and $10" from turning into italics / math; Safari before 16.4 lacks it, so
// those browsers get a slightly simpler pattern instead of a crash.
const LOOKBEHIND = (() => {
  try {
    return new RegExp('(?<!a)b').test('b')
  } catch {
    return false
  }
})()
const INLINE = new RegExp(
  [
    String.raw`\x60[^\x60\n]+\x60`, // `code`
    String.raw`!\[[^\]\n]*\]\(https?:\/\/[^)\s]+\)`, // ![alt](url)
    String.raw`\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)`, // [label](url)
    String.raw`\*\*[^*\n]+\*\*|__[^_\n]+__`, // bold
    String.raw`~~[^~\n]+~~`, // strike
    LOOKBEHIND
      ? String.raw`(?<![\w*])\*(?!\s)[^*\n]+?(?<!\s)\*(?!\w)|(?<![\w_])_(?!\s)[^_\n]+?(?<!\s)_(?![\w])` // italic
      : String.raw`\*(?![\s*])[^*\n]+?\*(?!\w)`,
    String.raw`\\\((?:[^\\\n]|\\(?!\)))+\\\)`, // \( math \)
    LOOKBEHIND
      ? String.raw`(?<![\w$\\])\$(?![\s\d])[^$\n]{1,200}?(?<!\s)\$(?![\w$])` // $math$ (not prices like $5)
      : String.raw`\$(?![\s\d])[^$\n]{1,200}?\$(?![\w$])`,
    String.raw`\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"\]]`, // bare URL
  ].join('|'),
  'g',
)
const safeHref = (href) => (/^(https?:|mailto:)/i.test(href) ? href : undefined)

// A paragraph that is only a video link (bare, or [title](url)) plays in the answer: YouTube through its
// privacy-enhanced player, direct .mp4 / .webm files in a <video>. Anything else stays a normal link.
const YT = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/i
export function videoOf(line) {
  const t = line.trim()
  const m = /^\[([^\]]+)\]\((https?:[^)\s]+)\)$/.exec(t)
  const url = m ? m[2] : /^https?:\/\/\S+$/.test(t) ? t : ''
  if (!url) return null
  const yt = YT.exec(url)
  if (yt) return { youtube: yt[1], title: m?.[1] || 'Video', url }
  if (/^https:\/\/\S+\.(mp4|webm)(\?\S*)?$/i.test(url)) return { file: url, title: m?.[1] || 'Video', url }
  return null
}

function Video({ youtube, file, title, url }) {
  return (
    <figure className="md-video">
      {youtube ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${youtube}`}
          title={title}
          loading="lazy"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          allowFullScreen
        />
      ) : (
        <video src={file} controls preload="metadata" />
      )}
      <figcaption>
        <a href={url} target="_blank" rel="noreferrer noopener">
          {title}
        </a>
      </figcaption>
    </figure>
  )
}

export function inline(text) {
  const nodes = []
  let last = 0
  let m
  const re = new RegExp(INLINE.source, 'g') // own copy: inline() recurses for bold / link text
  while ((m = re.exec(text))) {
    if (m.index > last) pushText(nodes, text.slice(last, m.index))
    const tok = m[0]
    const k = `${m.index}`
    if (tok.startsWith('`')) nodes.push(<code key={k}>{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('![')) {
      const [, alt, src] = /!\[([^\]]*)\]\(([^)]+)\)/.exec(tok)
      nodes.push(
        <a key={k} href={safeHref(src)} target="_blank" rel="noreferrer noopener" className="md-img">
          <img src={safeHref(src)} alt={alt} loading="lazy" referrerPolicy="no-referrer" />
        </a>,
      )
    } else if (tok.startsWith('[')) {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)
      nodes.push(
        <a key={k} href={safeHref(href)} target="_blank" rel="noreferrer noopener">
          {inline(label)}
        </a>,
      )
    } else if (tok.startsWith('**') || tok.startsWith('__'))
      nodes.push(<strong key={k}>{inline(tok.slice(2, -2))}</strong>)
    else if (tok.startsWith('~~')) nodes.push(<del key={k}>{tok.slice(2, -2)}</del>)
    else if (tok.startsWith('\\(')) nodes.push(<MathBlock key={k} tex={tok.slice(2, -2)} />)
    else if (tok.startsWith('$')) nodes.push(<MathBlock key={k} tex={tok.slice(1, -1)} />)
    else if (/^https?:/.test(tok))
      nodes.push(
        <a key={k} href={tok} target="_blank" rel="noreferrer noopener">
          {tok.length > 60 ? `${tok.slice(0, 57)}…` : tok}
        </a>,
      )
    else nodes.push(<em key={k}>{inline(tok.slice(1, -1))}</em>)
    last = m.index + tok.length
  }
  if (last < text.length) pushText(nodes, text.slice(last))
  return nodes
}

function pushText(nodes, s) {
  // keep single line breaks inside a paragraph
  s.split('\n').forEach((part, i) => {
    if (i) nodes.push(<br key={`br${nodes.length}`} />)
    if (part) nodes.push(part)
  })
}
