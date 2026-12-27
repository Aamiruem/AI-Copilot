import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { PROJECTS } from './src/site/portfolio/data.js'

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
  ['/projects', 'weekly', '0.9'],
  ['/fairness', 'monthly', '0.9'],
  ...PROJECTS.map((p) => [`/projects/${p.slug}`, 'monthly', p.featured ? '0.8' : '0.6']),
]

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * Public tools that get their own pre-built HTML (dist/<path>/index.html), so search engines and link previews see
 * the right title, description, canonical URL and a text summary before any JavaScript runs.
 */
const STATIC_PAGES = [
  {
    path: '/fairness',
    title: 'AI Fairness Checker: test a model or dataset for bias | Autopilot',
    description:
      'Free AI bias checker. Upload a CSV and see in seconds whether your model or data treats groups of people unfairly: disparate impact, equal opportunity and 7 more fairness metrics, with fixes. Runs in your browser.',
    body: '<h1>AI Fairness Checker</h1><p>Find out in seconds whether an AI model or a dataset treats groups of people unfairly, then fix it. Upload a CSV with the real outcome, a group column such as gender or age, and optionally the model decision or score. The file is analysed in your browser and never uploaded.</p><h2>Fairness metrics</h2><ul><li>Statistical parity (disparate impact, four-fifths rule)</li><li>Equal opportunity</li><li>Predictive equality</li><li>Predictive parity</li><li>Accuracy equality</li><li>Treatment equality</li><li>Balance for the positive and negative class</li></ul><h2>Bias fixes</h2><ul><li>Reweighing</li><li>Resampling</li><li>Disparate impact remover</li><li>Group thresholds</li></ul><p>Methods follow EqualityML by Equality AI (Apache-2.0).</p>',
  },
]

/** The site's index.html rewritten for one static page: its own title, description, canonical and text summary. */
function staticPage(html, page, site) {
  const t = escapeAttr(page.title)
  const d = escapeAttr(page.description)
  const url = site ? `${site}${page.path}` : ''
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${d}$2`)
    .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${t}$2`)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${d}$2`)
    .replace(/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${t}$2`)
    .replace(/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${d}$2`)
  if (url)
    out = out
      .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`)
      .replace(
        /<link rel="alternate" hreflang="x-default" href="[^"]*" \/>/,
        `<link rel="alternate" hreflang="x-default" href="${url}" />`,
      )
      .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url}" />`)
  // readable without JavaScript; React replaces it when the app starts
  return out.replace(/<div id="root">\s*<\/div>/, `<div id="root"><main class="seo-static">${page.body}</main></div>`)
}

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
    writeBundle(options) {
      const dir = options.dir || 'dist'
      const index = path.join(dir, 'index.html')
      if (!fs.existsSync(index)) return
      const html = fs.readFileSync(index, 'utf8')
      for (const page of STATIC_PAGES) {
        const target = path.join(dir, page.path.slice(1), 'index.html')
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, staticPage(html, page, site))
      }
    },
    generateBundle() {
      const robots = [
        'User-agent: *',
        'Allow: /',
        'Disallow: /app',
        ...(site ? ['', `Sitemap: ${site}/sitemap.xml`] : []),
        '',
      ]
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

/**
 * Self-host the OCR engine (Tesseract.js worker + LSTM WebAssembly cores) under /tesseract/. By default the library
 * loads these scripts from a CDN, which the Content-Security-Policy (script-src 'self') blocks, and a self-hosted
 * copy also works offline in the desktop app. Copied from node_modules at build time (nothing large in git); the
 * dev server serves the same paths. Language data is a plain download (connect-src), not a script.
 */
const TESSERACT_FILES = {
  'tesseract/worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract/core/tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract/core/tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js':
    'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  // on-device speech-to-text (AI Chat audio / video): ONNX Runtime WASM for transformers.js
  'ort/ort-wasm-simd-threaded.mjs': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
  'ort/ort-wasm-simd-threaded.wasm': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
}
function selfHostTesseract() {
  return {
    name: 'self-host-tesseract',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const key = (req.url || '').split('?')[0].replace(/^\//, '')
        if (!TESSERACT_FILES[key]) return next()
        res.setHeader('Content-Type', key.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
        res.end(fs.readFileSync(path.resolve(TESSERACT_FILES[key])))
      })
    },
    generateBundle() {
      for (const [fileName, src] of Object.entries(TESSERACT_FILES)) {
        this.emitFile({ type: 'asset', fileName, source: fs.readFileSync(path.resolve(src)) })
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), seo(env), selfHostTesseract()],
    base: '/', // absolute paths: public pages live at nested URLs (/blog/...); Electron serves the build at app://copilot/
    server: { port: 5173, host: '127.0.0.1' },
    worker: { format: 'es' }, // the speech-to-text worker is an ES module (code-split runtime)
    test: {
      environment: 'jsdom',
      setupFiles: './src/test-setup.js',
      env: { VITE_API_BASE: 'http://127.0.0.1:8000' },
    },
  }
})
