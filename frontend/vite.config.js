import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Normalised public site URL (https://example.com, no trailing slash), or '' when not configured. */
function siteUrl(raw) {
  if (!raw) return ''
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/**
 * Technical SEO at build time:
 * - canonical URL, absolute og:url / og:image / twitter:image and the JSON-LD url (crawlers need absolute URLs)
 * - optional Google Search Console verification meta tag
 * - robots.txt (always) and sitemap.xml (when VITE_SITE_URL is set)
 */
function seo(env) {
  const site = siteUrl(env.VITE_SITE_URL)
  const verification = (env.VITE_GOOGLE_SITE_VERIFICATION || '').trim()
  return {
    name: 'aamir-seo',
    transformIndexHtml(html) {
      const tags = []
      if (site) {
        const s = escapeAttr(site)
        tags.push(
          `<link rel="canonical" href="${s}/" />`,
          `<link rel="alternate" hreflang="en" href="${s}/" />`,
          `<link rel="alternate" hreflang="hi" href="${s}/" />`,
          `<link rel="alternate" hreflang="x-default" href="${s}/" />`,
          `<meta property="og:url" content="${s}/" />`,
          `<meta property="og:image" content="${s}/og-image.jpg" />`,
          `<meta name="twitter:image" content="${s}/og-image.jpg" />`,
        )
        html = html.replace('"@type": "WebApplication",', `"@type": "WebApplication",\n        "url": "${s}/",`)
      }
      if (verification) {
        tags.push(`<meta name="google-site-verification" content="${escapeAttr(verification)}" />`)
      }
      return tags.length ? html.replace('</head>', `    ${tags.join('\n    ')}\n  </head>`) : html
    },
    generateBundle() {
      const robots = ['User-agent: *', 'Allow: /', ...(site ? ['', `Sitemap: ${site}/sitemap.xml`] : []), '']
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots.join('\n') })
      if (site) {
        const today = new Date().toISOString().slice(0, 10)
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source:
            '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
            `  <url><loc>${site}/</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>\n` +
            '</urlset>\n',
        })
      } else {
        this.warn('VITE_SITE_URL is not set: no sitemap.xml, canonical URL or absolute Open Graph image.')
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), seo(env)],
    base: './', // relative asset paths so the build also loads inside the Electron shell (app://)
    server: { port: 5173, host: '127.0.0.1' },
  }
})
