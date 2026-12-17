import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown, highlight, parseChart } from '../components/Markdown'

describe('Markdown (AI Chat answers)', () => {
  it('renders tables, italics, strikethrough, task lists and callouts', () => {
    const md = [
      '| Plan | Price |',
      '|---|---:|',
      '| Basic | ₹99 |',
      '| Pro | ₹499 |',
      '',
      'This is *really* ~~not~~ important and costs $5 or $10.',
      '',
      '- [x] Book flights',
      '- [ ] Pack bags',
      '',
      '> ⚠️ Warning: check the visa rules.',
    ].join('\n')
    const { container } = render(<Markdown text={md} />)
    expect(container.querySelectorAll('table tr')).toHaveLength(3)
    expect(container.querySelector('td[style*="right"]').textContent).toBe('₹99')
    expect(container.querySelector('em').textContent).toBe('really')
    expect(container.querySelector('del').textContent).toBe('not')
    expect(container.textContent).toContain('$5 or $10') // prices are not treated as math
    expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(2)
    expect(container.querySelector('input[type=checkbox]').checked).toBe(true)
    expect(container.querySelector('blockquote.warn')).not.toBeNull()
  })

  it('never injects HTML from the model and only links http(s)', () => {
    const { container } = render(
      <Markdown text={'<img src=x onerror=alert(1)> [click](javascript:alert(1)) see https://example.com/a.'} />,
    )
    expect(container.querySelector('img')).toBeNull()
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toEqual(['https://example.com/a'])
  })

  it('highlights code, offers copy and download, keeps an unclosed fence while streaming', () => {
    const { container } = render(<Markdown text={'```python\ndef add(a, b):\n    return a + 1  # sum\n```\nDone'} />)
    expect(container.querySelector('.tok-k').textContent).toBe('def')
    expect(container.querySelector('.tok-f').textContent).toBe('add')
    expect(container.querySelector('.tok-c').textContent).toBe('# sum')
    expect(screen.getByLabelText('Download code')).toBeTruthy()
    expect(screen.getByText('Done')).toBeTruthy()
    const live = render(<Markdown text={'Here:\n```js\nconst x = "a'} streaming />)
    expect(live.container.querySelector('.code-block code').textContent).toBe('const x = "a')
    expect(highlight('x = "q" // c', 'js').length).toBeGreaterThan(2)
  })

  it('parses chart blocks and rejects bad data', () => {
    const c = parseChart('{"type":"line","labels":["Jan","Feb"],"series":[{"name":"Sales","values":[3,5]}]}')
    expect(c.type).toBe('line')
    expect(c.series[0].values).toEqual([3, 5])
    expect(() => parseChart('{"labels":[],"series":[]}')).toThrow()
    const { container } = render(
      <Markdown
        text={'```chart\n{"type":"bar","title":"Q","labels":["A","B"],"series":[{"name":"x","values":[1,2]}]}\n```'}
      />,
    )
    expect(container.querySelectorAll('.md-chart rect')).toHaveLength(2)
  })
})

describe('mixed lists', () => {
  it('shows bullets under numbered steps without using up numbers', () => {
    render(<Markdown text={'1. Plan\n   - first detail\n   - second detail\n\n2. Build\n   - third detail'} />)
    const item = (text) => screen.getByText(text).closest('li')
    expect(item('Plan').value).toBe(1)
    expect(item('Build').value).toBe(2)
    expect(item('first detail')).toHaveStyle({ listStyleType: 'disc' })
  })
})
