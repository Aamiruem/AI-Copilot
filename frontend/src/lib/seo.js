// Per-page SEO for the single-page app: title, description, canonical URL, Open Graph and JSON-LD.
import { useEffect } from 'react'
import { BRAND } from './brand'

const SITE = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')

function setMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

export function useSeo({ title, description, path = '/', jsonLd, noindex = false, suffix, image }) {
  useEffect(() => {
    const full = title ? `${title} | ${suffix || BRAND.name}` : `${BRAND.name} — ${BRAND.fullTagline}`
    document.title = full
    setMeta('name', 'description', description || BRAND.description)
    setMeta('property', 'og:title', full)
    setMeta('property', 'og:description', description || BRAND.description)
    setMeta('name', 'twitter:title', full)
    setMeta('name', 'twitter:description', description || BRAND.description)
    setMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large')
    if (noindex)
      document.head.querySelector('link[rel="canonical"]')?.remove() // error pages have no canonical
    else if (SITE) {
      let link = document.head.querySelector('link[rel="canonical"]')
      if (!link) {
        link = document.createElement('link')
        link.rel = 'canonical'
        document.head.appendChild(link)
      }
      link.href = `${SITE}${path === '/' ? '/' : path}`
      setMeta('property', 'og:url', link.href)
    }
    // per-page share image (Open Graph / Twitter); pages without one keep the site default from index.html
    const og = document.head.querySelector('meta[property="og:image"]')
    if (og && !og.dataset.default) og.dataset.default = og.getAttribute('content') || ''
    if (og) og.setAttribute('content', image ? `${SITE || window.location.origin}${image}` : og.dataset.default)
    const tw = document.head.querySelector('meta[name="twitter:image"]')
    if (tw && !tw.dataset.default) tw.dataset.default = tw.getAttribute('content') || ''
    if (tw) tw.setAttribute('content', image ? `${SITE || window.location.origin}${image}` : tw.dataset.default)
    let script = document.getElementById('ld-page')
    if (jsonLd) {
      if (!script) {
        script = document.createElement('script')
        script.type = 'application/ld+json'
        script.id = 'ld-page'
        document.head.appendChild(script)
      }
      script.textContent = JSON.stringify(jsonLd)
    } else if (script) {
      script.remove()
    }
  }, [title, description, path, noindex, suffix, image, jsonLd ? JSON.stringify(jsonLd) : ''])
}

export function breadcrumbLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      ...(SITE ? { item: `${SITE}${it.path}` } : {}),
    })),
  }
}

export const siteUrl = SITE
