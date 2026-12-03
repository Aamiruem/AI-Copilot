import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitCompare,
  Github,
  Search,
  Star,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link, navigate } from '../../lib/router'
import { PROJECTS, STATUS, categoryLabel, findProjects, getProject } from './data'
import { Thumb } from './covers'

// ------------------------------------------------------------------ small persisted stores (per browser)
function createListStore(key, max) {
  const listeners = new Set()
  let cache = null
  const read = () => {
    if (cache) return cache
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]')
      cache = Array.isArray(v) ? v.filter((slug) => getProject(slug)) : []
    } catch {
      cache = []
    }
    return cache
  }
  const write = (list) => {
    cache = list.slice(0, max)
    try {
      localStorage.setItem(key, JSON.stringify(cache))
    } catch {
      /* storage unavailable: kept for this visit only */
    }
    listeners.forEach((fn) => fn())
  }
  return {
    get: read,
    toggle: (slug) => write(read().includes(slug) ? read().filter((s) => s !== slug) : [slug, ...read()]),
    push: (slug) => write([slug, ...read().filter((s) => s !== slug)]),
    remove: (slug) => write(read().filter((s) => s !== slug)),
    clear: () => write([]),
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

export const saved = createListStore('pf.saved', 50)
export const recent = createListStore('pf.recent', 6)
export const compare = createListStore('pf.compare', 3) // at most three side by side

export function useList(store) {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

// ------------------------------------------------------------------ toasts (portfolio-local, polite)
const toastListeners = new Set()
export function pfToast(text, tone = 'ok') {
  toastListeners.forEach((fn) => fn({ id: Math.random().toString(36).slice(2), text, tone }))
}
export function Toasts() {
  const [items, setItems] = useState([])
  useEffect(() => {
    const on = (t) => {
      setItems((l) => [...l, t].slice(-3))
      setTimeout(() => setItems((l) => l.filter((x) => x.id !== t.id)), 3200)
    }
    toastListeners.add(on)
    return () => toastListeners.delete(on)
  }, [])
  return (
    <div className="pf-toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`pf-toast ${t.tone}`} role={t.tone === 'err' ? 'alert' : 'status'}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

export async function copyText(text, label = 'Link copied') {
  try {
    await navigator.clipboard.writeText(text)
    pfToast(label)
  } catch {
    pfToast(`Copy this: ${text}`, 'err')
  }
}

export async function shareProject(project) {
  const url = `${window.location.origin}/projects/${project.slug}`
  if (navigator.share) {
    try {
      await navigator.share({ title: project.title, text: project.summary, url })
      return
    } catch (e) {
      if (e?.name === 'AbortError') return
    }
  }
  copyText(url, 'Project link copied')
}

// ------------------------------------------------------------------ reveal on scroll + counters
export function useReveal() {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || shown) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return undefined
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    io.observe(el)
    // never leave content hidden if the observer is late or unsupported in an embedded view
    const fallback = setTimeout(() => setShown(true), 1200)
    return () => {
      io.disconnect()
      clearTimeout(fallback)
    }
  }, [shown])
  return [ref, shown]
}

export function Reveal({ as: Tag = 'div', className = '', children, ...rest }) {
  const [ref, shown] = useReveal()
  return (
    <Tag ref={ref} className={`pf-reveal ${shown ? 'in' : ''} ${className}`} {...rest}>
      {children}
    </Tag>
  )
}

export function Counter({ value, label, hint }) {
  const [ref, shown] = useReveal()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!shown) return undefined
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce || value <= 1) {
      setN(value)
      return undefined
    }
    let raf
    const t0 = performance.now()
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / 900)
      setN(Math.round(value * (1 - (1 - p) ** 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [shown, value])
  return (
    <div className="pf-stat" ref={ref} title={hint}>
      <b>{n}</b>
      <span>{label}</span>
    </div>
  )
}

// ------------------------------------------------------------------ badges
export function StatusPill({ status }) {
  const s = STATUS[status]
  if (!s) return null
  return <span className={`pf-status t-${s.tone}`}>{s.label}</span>
}

export function TechChips({ tech, max = 5 }) {
  const shown = tech.slice(0, max)
  return (
    <ul className="pf-chips" aria-label="Technologies">
      {shown.map((t) => (
        <li key={t}>{t}</li>
      ))}
      {tech.length > max && <li className="more">+{tech.length - max}</li>}
    </ul>
  )
}

// ------------------------------------------------------------------ project card (grid + list views)
export function ProjectCard({ project: p, view = 'grid' }) {
  const savedList = useList(saved)
  const compareList = useList(compare)
  const isSaved = savedList.includes(p.slug)
  const inCompare = compareList.includes(p.slug)
  const href = `/projects/${p.slug}`
  return (
    <article className={`pf-card ${view === 'list' ? 'list' : ''}`}>
      <Link to={href} className="pf-card-media" aria-label={`${p.title} — view details`} tabIndex={-1}>
        <Thumb project={p} />
        <span className="pf-card-badges">
          <span className="pf-cat">{categoryLabel(p.category)}</span>
          {p.featured && (
            <span className="pf-feat" title="Featured project">
              <Star size={12} aria-hidden="true" /> Featured
            </span>
          )}
        </span>
      </Link>
      <div className="pf-card-body">
        <div className="pf-card-top">
          <StatusPill status={p.status} />
          <div className="pf-card-tools">
            <button
              className={`pf-icon ${isSaved ? 'on' : ''}`}
              aria-pressed={isSaved}
              aria-label={isSaved ? `Remove ${p.title} from saved` : `Save ${p.title}`}
              title={isSaved ? 'Saved' : 'Save project'}
              onClick={() => {
                saved.toggle(p.slug)
                pfToast(isSaved ? 'Removed from saved' : 'Saved — find it under “Saved”')
              }}
            >
              {isSaved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
            </button>
            <button
              className={`pf-icon ${inCompare ? 'on' : ''}`}
              aria-pressed={inCompare}
              aria-label={inCompare ? `Remove ${p.title} from comparison` : `Compare ${p.title}`}
              title={inCompare ? 'In comparison' : 'Add to comparison (up to 3)'}
              onClick={() => {
                if (!inCompare && compareList.length >= 3) {
                  pfToast('You can compare up to 3 projects', 'err')
                  return
                }
                compare.toggle(p.slug)
              }}
            >
              <GitCompare size={16} />
            </button>
          </div>
        </div>
        <h3>
          <Link to={href}>{p.title}</Link>
        </h3>
        {p.subtitle && <p className="pf-sub">{p.subtitle}</p>}
        <p className="pf-summary">{p.summary}</p>
        <TechChips tech={p.tech} max={view === 'list' ? 8 : 5} />
        <div className="pf-card-actions">
          <Link to={href} className="pf-btn sm primary">
            View details <ArrowRight size={15} />
          </Link>
          {p.links.demo && (
            <a className="pf-btn sm ghost" href={p.links.demo} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} /> Live demo
            </a>
          )}
          {p.links.repo && (
            <a className="pf-btn sm ghost" href={p.links.repo} target="_blank" rel="noopener noreferrer">
              <Github size={15} /> Code
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

export function CardSkeleton() {
  return (
    <div className="pf-card skeleton" aria-hidden="true">
      <div className="pf-card-media" />
      <div className="pf-card-body">
        <i />
        <i />
        <i className="short" />
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ dialogs
function useDialogKeys(open, onClose, extra) {
  useEffect(() => {
    if (!open) return undefined
    const prev = document.activeElement
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      else extra?.(e)
    }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('pf-noscroll')
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.classList.remove('pf-noscroll')
      prev?.focus?.()
    }
  }, [open, onClose, extra])
}

export function Lightbox({ images, index, onClose, onIndex }) {
  const open = index !== null && index !== undefined
  const extra = (e) => {
    if (e.key === 'ArrowRight') onIndex((index + 1) % images.length)
    if (e.key === 'ArrowLeft') onIndex((index - 1 + images.length) % images.length)
  }
  useDialogKeys(open, onClose, open ? extra : null)
  const closeRef = useRef(null)
  useEffect(() => {
    if (open) closeRef.current?.focus()
  }, [open])
  if (!open) return null
  const [src, caption] = images[index]
  return (
    <div className="pf-lightbox" role="dialog" aria-modal="true" aria-label={caption} onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        <img src={src} alt={caption} />
        <figcaption>
          {caption} <small>{`${index + 1} / ${images.length}`}</small>
        </figcaption>
      </figure>
      <button ref={closeRef} className="pf-lb-btn close" aria-label="Close" onClick={onClose}>
        <X size={20} />
      </button>
      {images.length > 1 && (
        <>
          <button
            className="pf-lb-btn prev"
            aria-label="Previous image"
            onClick={(e) => {
              e.stopPropagation()
              onIndex((index - 1 + images.length) % images.length)
            }}
          >
            <ChevronLeft size={22} />
          </button>
          <button
            className="pf-lb-btn next"
            aria-label="Next image"
            onClick={(e) => {
              e.stopPropagation()
              onIndex((index + 1) % images.length)
            }}
          >
            <ChevronRight size={22} />
          </button>
        </>
      )}
    </div>
  )
}

/** Floating tray + side-by-side comparison of up to three projects. */
export function CompareTray() {
  const list = useList(compare)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useDialogKeys(open, close)
  const projects = list.map(getProject).filter(Boolean)
  useEffect(() => {
    if (!projects.length) setOpen(false)
  }, [projects.length])
  if (!projects.length) return null
  const rows = [
    ['Category', (p) => categoryLabel(p.category)],
    ['Status', (p) => <StatusPill status={p.status} />],
    ['Featured', (p) => (p.featured ? 'Yes' : 'No')],
    ['Last updated', (p) => new Date(p.updated).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })],
    ['Technologies', (p) => <TechChips tech={p.tech} max={20} />],
    ['Key features', (p) => (p.features?.length ? `${p.features.length} documented` : '—')],
    [
      'Links',
      (p) => (
        <span className="pf-row-links">
          {p.links.demo && (
            <a href={p.links.demo} target="_blank" rel="noopener noreferrer">
              Live demo
            </a>
          )}
          {p.links.repo && (
            <a href={p.links.repo} target="_blank" rel="noopener noreferrer">
              Code
            </a>
          )}
          {!p.links.demo && !p.links.repo && '—'}
        </span>
      ),
    ],
  ]
  return (
    <>
      <div className="pf-compare-tray" role="region" aria-label="Project comparison">
        <span>
          <GitCompare size={16} aria-hidden="true" /> {projects.length} selected
        </span>
        <ul>
          {projects.map((p) => (
            <li key={p.slug}>
              {p.title}
              <button aria-label={`Remove ${p.title}`} onClick={() => compare.remove(p.slug)}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
        <button className="pf-btn sm primary" disabled={projects.length < 2} onClick={() => setOpen(true)}>
          Compare
        </button>
        <button className="pf-btn sm ghost" onClick={compare.clear}>
          Clear
        </button>
      </div>
      {open && (
        <div className="pf-modal-wrap" role="dialog" aria-modal="true" aria-label="Compare projects" onClick={close}>
          <div className="pf-modal wide" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Compare projects</h2>
              <button className="pf-icon" aria-label="Close comparison" onClick={close} autoFocus>
                <X size={18} />
              </button>
            </header>
            <div className="pf-compare-scroll">
              <table className="pf-compare">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Attribute</span>
                    </th>
                    {projects.map((p) => (
                      <th key={p.slug} scope="col">
                        <Link
                          to={`/projects/${p.slug}`}
                          onClick={() => {
                            close()
                          }}
                        >
                          {p.title}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, cell]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {projects.map((p) => (
                        <td key={p.slug}>{cell(p)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

/** Global project search (Ctrl+K or "/"): every project, matched on title, text, tech and category. */
export function SearchDialog({ open, onClose }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const results = useMemo(() => findProjects(PROJECTS, { query: q, sort: 'featured' }).slice(0, 8), [q])
  const go = (p) => {
    onClose()
    navigate(`/projects/${p.slug}`)
  }
  const extra = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(results.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault()
      go(results[active])
    }
  }
  useDialogKeys(open, onClose, open ? extra : null)
  useEffect(() => {
    if (open) {
      setQ('')
      setActive(0)
    }
  }, [open])
  useEffect(() => setActive(0), [q])
  if (!open) return null
  return (
    <div className="pf-modal-wrap top" role="dialog" aria-modal="true" aria-label="Search projects" onClick={onClose}>
      <div className="pf-modal pf-search" onClick={(e) => e.stopPropagation()}>
        <label className="pf-search-input">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Search projects</span>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search projects, technologies, categories…"
            role="combobox"
            aria-expanded="true"
            aria-controls="pf-search-results"
            aria-activedescendant={results[active] ? `pf-sr-${results[active].slug}` : undefined}
          />
          <kbd>Esc</kbd>
        </label>
        <ul id="pf-search-results" role="listbox" className="pf-search-results">
          {results.map((p, i) => (
            <li
              key={p.slug}
              id={`pf-sr-${p.slug}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : ''}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(p)}
            >
              <b>{p.title}</b>
              <small>
                {categoryLabel(p.category)} · {p.tech.slice(0, 4).join(', ')}
              </small>
            </li>
          ))}
          {!results.length && <li className="pf-empty-row">No project matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  )
}
