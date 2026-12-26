import { render } from '@testing-library/react'
import { Bell } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { AppMark, markColors } from '../components/AppMark'

describe('app logos', () => {
  it('draws an emblem for flagship modules and a coloured icon tile for every other page', () => {
    const { container, rerender } = render(<AppMark id="jarvis" Icon={Bell} />)
    expect(container.querySelector('[data-mark="jarvis"] svg')).not.toBeNull()
    rerender(<AppMark id="notifications" Icon={Bell} />)
    const tile = container.querySelector('.app-mark')
    expect(tile.dataset.mark).toBeUndefined()
    expect(tile.querySelector('svg.lucide')).not.toBeNull()
  })

  it('gives each page a stable two-colour gradient', () => {
    expect(markColors('ultron')).toEqual(['#ef4444', '#450a0a'])
    expect(markColors('reports')).toEqual(markColors('reports'))
    expect(markColors('reports')).toHaveLength(2)
  })
})
