/** A category colour as readable text: unchanged on dark pages, deepened on light ones (--hue-keep in styles.css). */
export const ink = (color) => `color-mix(in srgb, ${color} var(--hue-keep), var(--text))`
