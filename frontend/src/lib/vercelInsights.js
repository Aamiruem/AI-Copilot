// Vercel Web Analytics + Speed Insights: cookieless page views and real-user performance (Core Web Vitals).
// Only builds made on Vercel get them: Vercel passes VITE_VERCEL_ENV to Vite builds. The build on this PC and other
// hosts leave it unset, so this whole block is dropped from their bundle.
export function initVercelInsights() {
  if (!import.meta.env.VITE_VERCEL_ENV) return
  import('@vercel/analytics').then(({ inject }) => inject({ mode: 'production' })).catch(() => {})
  import('@vercel/speed-insights').then(({ injectSpeedInsights }) => injectSpeedInsights()).catch(() => {})
}
