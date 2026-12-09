import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { pageHue } from '../lib/nav'
import { PAGES } from '../lib/pages'
import { PageHighlights, PageIcon } from './PageHeader'

/** Responsive, lazy-loaded image with intrinsic size (prevents layout shift). */
export function ResponsiveImage({ image, sizes = '(max-width: 900px) 100vw, 50vw', eager = false, className = '' }) {
  return (
    <img
      className={className}
      src={image.src}
      srcSet={image.srcSet}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={image.alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      // lowercase: React 18 drops the camelCase prop (React 19 maps it); the hint speeds up the hero image (LCP)
      {...{ fetchpriority: eager ? 'high' : 'auto' }}
    />
  )
}

/** Full-screen image viewer. Closes on Escape, backdrop click or the close button. */
export function Lightbox({ image, onClose }) {
  const closeRef = useRef(null)
  useEffect(() => {
    if (!image) return undefined
    closeRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [image, onClose])

  if (!image) return null
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={image.title} onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} className="lightbox-close" onClick={onClose} aria-label="Close image">
          <X size={20} />
        </button>
        <img src={image.src} width={image.width} height={image.height} alt={image.alt} />
        <figcaption>
          <b>{image.title}</b> — {image.caption}
        </figcaption>
      </figure>
    </div>
  )
}

/**
 * Page header: text on one side, the COMPLETE image on the other (never cropped — it keeps its own aspect
 * ratio). Clicking the image opens it full screen.
 */
export function PageHero({ id, image, eyebrow, title, sub, children }) {
  const [zoom, setZoom] = useState(false)
  return (
    <>
      <header className="page-hero" style={id ? { '--hue': pageHue(id, PAGES[id]?.hue) } : undefined}>
        <div className="page-hero-body">
          {id && <PageIcon id={id} size={28} />}
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
          {children && <div className="page-hero-actions">{children}</div>}
        </div>
        <button
          type="button"
          className="page-hero-figure"
          onClick={() => setZoom(true)}
          aria-label={`View full image: ${image.title}`}
        >
          <ResponsiveImage image={image} sizes="(max-width: 900px) 100vw, 42vw" eager className="page-hero-img" />
        </button>
        <Lightbox image={zoom ? image : null} onClose={() => setZoom(false)} />
      </header>
      {id && <PageHighlights id={id} />}
    </>
  )
}
