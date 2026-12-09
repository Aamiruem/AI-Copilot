import { describe, expect, it } from 'vitest'
import { CATEGORY_OF, NAV_CATEGORIES, NAV_ITEM, pageHue } from '../lib/nav'

describe('navigation categories', () => {
  it('lists every page exactly once, each with an icon and a description', () => {
    const ids = NAV_CATEGORIES.flatMap((c) => c.items.map((i) => i.id))
    expect(new Set(ids).size).toBe(ids.length)
    for (const c of NAV_CATEGORIES) {
      expect(c.items.length).toBeGreaterThan(0)
      for (const i of c.items) {
        expect(i.icon).toBeTruthy()
        expect(i.hint.length).toBeGreaterThan(5)
      }
    }
    expect(NAV_ITEM.crm.label).toBe('UltraCRM')
  })

  it('gives each category its own colour, shared by its pages', () => {
    const hues = NAV_CATEGORIES.map((c) => c.hue)
    expect(new Set(hues).size).toBe(hues.length)
    expect(CATEGORY_OF.crm.id).toBe('sales')
    expect(pageHue('cyber-vulns')).toBe(CATEGORY_OF.cyber.hue)
    expect(pageHue('not-a-page', '#123456')).toBe('#123456')
  })
})
