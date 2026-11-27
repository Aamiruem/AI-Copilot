import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'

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
      fetchPriority={eager ? 'high' : 'auto'}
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

/** Page header with a background image, gradient scrim and optional actions. */
export function PageHero({ image, eyebrow, title, sub, children }) {
  return (
    <header className="page-hero">
      <ResponsiveImage image={image} sizes="100vw" eager className="page-hero-img" />
      <div className="page-hero-scrim" />
      <div className="page-hero-body">
        <div>
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
        </div>
        {children && <div className="page-hero-actions">{children}</div>}
      </div>
    </header>
  )
}
