import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// public pages listed in the sitemap (blog articles are linked from /blog)
const PUBLIC_ROUTES = [
  ['/', 'weekly', '1.0'],
  ['/features', 'monthly', '0.9'],
  ['/solutions', 'monthly', '0.8'],
  ['/pricing', 'monthly', '0.8'],
  ['/blog', 'weekly', '0.7'],
  ['/docs', 'monthly', '0.7'],
  ['/about', 'yearly', '0.5'],
  ['/contact', 'yearly', '0.5'],
  ['/privacy', 'yearly', '0.3'],
  ['/terms', 'yearly', '0.3'],
  ['/register', 'yearly', '0.4'],
]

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
          // English and Hindi share one URL (the language switch is client-side), so only x-default is valid;
          // en/hi alternates pointing at the same URL are reported as broken hreflang pairs.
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
      const robots = ['User-agent: *', 'Allow: /', 'Disallow: /app', ...(site ? ['', `Sitemap: ${site}/sitemap.xml`] : []), '']
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots.join('\n') })
      if (site) {
        const today = new Date().toISOString().slice(0, 10)
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source:
            '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
            PUBLIC_ROUTES.map(
              ([path, freq, priority]) =>
                `  <url><loc>${site}${path}</loc><lastmod>${today}</lastmod><changefreq>${freq}</changefreq><priority>${priority}</priority></url>\n`,
            ).join('') +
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
    base: '/', // absolute paths: public pages live at nested URLs (/blog/...); Electron serves the build at app://copilot/
    server: { port: 5173, host: '127.0.0.1' },
    test: {
      environment: 'jsdom',
      setupFiles: './src/test-setup.js',
      env: { VITE_API_BASE: 'http://127.0.0.1:8000' },
    },
  }
})
