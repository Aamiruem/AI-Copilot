// Real pictures of a thing or a problem, found by NAME on Wikipedia, else on Wikimedia Commons. These sites serve web
// pages directly (origin=*). Only the name is sent, never the user's picture, and nothing that signs the user in.
const seen = new Map()
const text = (html) =>
  String(html || '')
    .replace(/<[^>]+>/g, '')
    .trim()
    .slice(0, 80)
const PHOTO = /^https:\/\/(?:upload|thumb)\.wikimedia\.org\//

async function ask(site, params) {
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params })
  const r = await fetch(`https://${site}/w/api.php?${q}`, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  return (r.ok && (await r.json()).query?.pages) || []
}

async function one(name) {
  const [page] = await ask('en.wikipedia.org', {
    titles: name,
    redirects: '1',
    prop: 'pageimages|pageprops',
    ppprop: 'disambiguation',
    piprop: 'thumbnail',
    pilicense: 'free',
    pithumbsize: '480',
  })
  const src = page?.thumbnail?.source
  if (!page?.pageprops && PHOTO.test(src))
    return {
      title: page.title,
      image: src,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      text: page.title,
    }
  const [file] = await ask('commons.wikimedia.org', {
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${name} filetype:bitmap`,
    gsrlimit: '1',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '480',
    iiextmetadatafilter: 'LicenseShortName|Artist',
  })
  const info = file?.imageinfo?.[0]
  if (!PHOTO.test(info?.thumburl) || !info.descriptionurl?.startsWith('https://commons.wikimedia.org/')) return null
  const by = [info.extmetadata?.Artist, info.extmetadata?.LicenseShortName].map((x) => text(x?.value)).filter(Boolean)
  return { title: name, image: info.thumburl, url: info.descriptionurl, text: by.join(', ') }
}

/** At most one picture for each name; a name without one is simply left out. */
export async function pictures(names) {
  const list = await Promise.all(
    [...new Set(names)].slice(0, 3).map(async (n) => {
      if (!seen.has(n)) {
        const p = await one(n).catch(() => null)
        if (!p) return null
        seen.set(n, { ...p, asked: n })
      }
      return seen.get(n)
    }),
  )
  return list.filter((p, i) => p && list.findIndex((x) => x?.image === p.image) === i)
}
