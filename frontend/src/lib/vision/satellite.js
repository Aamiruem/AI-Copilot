// Pictures from above. "detail": Esri World Imagery, sharp enough for houses, but taken months or years ago.
// "daily": NASA's picture of a given day, for clouds, smoke, floods and snow; one dot is about 375 metres.

const W = 1600
const H = 900
export const SPAN = { detail: 0.012, daily: 4 } // height of the picture in degrees
const LIMIT = { detail: [0.002, 1], daily: [1, 30] }

/** Yesterday, because today's picture is usually not finished. */
export const latestDay = (now = Date.now()) => new Date(now - 86400000).toISOString().slice(0, 10)

export function satellite({ lat, lon, layer = 'detail', span, date }) {
  const [min, max] = LIMIT[layer]
  const high = Math.max(min, Math.min(max, span || SPAN[layer]))
  const wide = (high * W) / H / Math.max(0.2, Math.cos((lat * Math.PI) / 180))
  const y0 = Math.max(-85, lat - high / 2)
  const y1 = Math.min(85, lat + high / 2)
  const box = [lon - wide / 2, y0, lon + wide / 2, y1].map((v) => v.toFixed(5)).join(',')
  const day = date && date <= latestDay() ? date : latestDay()
  const url =
    layer === 'daily'
      ? 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1' +
        `&LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor&SRS=EPSG:4326&BBOX=${box}&WIDTH=1280&HEIGHT=720&FORMAT=image/jpeg&TIME=${day}`
      : `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${box}` +
        `&bboxSR=4326&imageSR=3857&size=${W},${H}&format=jpg&f=image`
  return {
    url,
    span: high,
    date: layer === 'daily' ? day : '',
    credit: layer === 'daily' ? 'NASA GIBS, VIIRS' : 'Esri, Maxar, Earthstar Geographics',
    note:
      layer === 'daily'
        ? `Taken on ${day}. One dot is about 375 m, so single houses do not show.`
        : 'Sharp, but not live: it can be months or years old.',
  }
}
