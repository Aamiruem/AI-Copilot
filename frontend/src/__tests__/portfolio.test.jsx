import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CATEGORIES, PROJECTS, findProjects, getProject, projectStats } from '../site/portfolio/data'
import { fetchRepos } from '../site/portfolio/GitHubRepos'
import { Portfolio } from '../site/portfolio/Portfolio'

describe('portfolio data', () => {
  it('has unique slugs and every project uses known categories and statuses', () => {
    const slugs = PROJECTS.map((p) => p.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    const known = new Set(CATEGORIES.map((c) => c.id))
    for (const p of PROJECTS) {
      expect(p.categories).toContain(p.category)
      p.categories.forEach((c) => expect(known.has(c)).toBe(true))
      expect(['live', 'completed', 'prototype', 'building']).toContain(p.status)
      // links are real URLs or absent — never "#" placeholders
      for (const url of [p.links.demo, p.links.repo, ...(p.links.more || []).map((m) => m[1])].filter(Boolean)) {
        expect(url).toMatch(/^https:\/\//)
      }
    }
  })

  it('includes the ten featured projects the brief asked for', () => {
    const featured = PROJECTS.filter((p) => p.featured).map((p) => p.slug)
    expect(featured).toHaveLength(10)
    for (const slug of ['crop-yield-prediction', 'rag-chatbot', 'arvixa-ecommerce', 'jarvis-ai-assistant']) {
      expect(featured).toContain(slug)
    }
  })

  it('computes statistics from the project list', () => {
    const list = [
      { categories: ['ml'], featured: true, status: 'live', tech: ['Python', 'Pandas'] },
      { categories: ['fullstack', 'web'], featured: false, status: 'completed', tech: ['React', 'Python'] },
      { categories: ['analytics', 'dashboards'], featured: false, status: 'live', tech: ['Power BI'] },
    ]
    expect(projectStats(list)).toEqual({
      total: 3,
      aiml: 1,
      fullstack: 1,
      analytics: 1,
      featured: 1,
      live: 2,
      technologies: 4,
    })
    expect(projectStats().total).toBe(PROJECTS.length)
  })

  it('searches name, description, technology and category, and filters by category', () => {
    expect(findProjects(PROJECTS, { query: 'faiss' }).map((p) => p.slug)).toEqual(['rag-chatbot'])
    expect(findProjects(PROJECTS, { query: 'power bi' }).map((p) => p.slug)).toContain('retail-sales-insights')
    expect(findProjects(PROJECTS, { query: 'generative ai' }).length).toBeGreaterThan(0) // category label
    const fullstack = findProjects(PROJECTS, { category: 'fullstack' })
    expect(fullstack.every((p) => p.categories.includes('fullstack'))).toBe(true)
    // search and category combine
    const reactMl = findProjects(PROJECTS, { query: 'react', category: 'ml' })
    expect(reactMl.map((p) => p.slug).sort()).toEqual(['arvixa-ecommerce', 'real-estate-price-prediction'])
    expect(reactMl.every((p) => p.categories.includes('ml') && p.tech.includes('React'))).toBe(true)
    expect(findProjects(PROJECTS, { query: 'zzzz-nothing' })).toEqual([])
  })

  it('sorts latest, alphabetical and featured-first', () => {
    const latest = findProjects(PROJECTS, { sort: 'latest' })
    for (let i = 1; i < latest.length; i += 1) expect(latest[i - 1].updated >= latest[i].updated).toBe(true)
    const az = findProjects(PROJECTS, { sort: 'az' }).map((p) => p.title)
    expect(az).toEqual([...az].sort((a, b) => a.localeCompare(b)))
    const feat = findProjects(PROJECTS, { sort: 'featured' })
    const firstNon = feat.findIndex((p) => !p.featured)
    expect(feat.slice(firstNon).every((p) => !p.featured)).toBe(true)
  })
})

describe('GitHub repositories', () => {
  it('pages through the API and maps the fields', async () => {
    const page = (n, count) =>
      Array.from({ length: count }, (_, i) => ({
        name: `r${n}-${i}`,
        html_url: `https://github.com/x/r${n}-${i}`,
        description: null,
        language: 'Python',
        stargazers_count: 1,
        forks_count: 0,
        fork: false,
        homepage: '',
        pushed_at: '2026-01-01T00:00:00Z',
      }))
    const fetchImpl = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => (/[?&]page=1(&|$)/.test(url) ? page(1, 100) : page(2, 3)),
    }))
    const repos = await fetchRepos('x', fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(repos).toHaveLength(103)
    expect(repos[0]).toMatchObject({ name: 'r1-0', description: '', stars: 1, url: 'https://github.com/x/r1-0' })
  })

  it('reports the rate limit clearly', async () => {
    const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({}) })
    await expect(fetchRepos('x', fetchImpl)).rejects.toThrow(/rate limit/)
  })
})

describe('projects page', () => {
  it('renders the home page with hero, filters and project cards', () => {
    window.history.pushState(null, '', '/projects')
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => [] }))
    render(<Portfolio />)
    expect(
      screen.getByRole('heading', { level: 1, name: /Building Intelligent Solutions Through Technology/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Explore My Projects' })).toBeInTheDocument()
    const filters = screen.getByRole('group', { name: 'Filter by category' })
    fireEvent.click(within(filters).getByRole('button', { name: /Dashboards/ }))
    expect(window.location.search).toContain('cat=dashboards')
  })

  it('renders a project details page and unknown slugs as not found', () => {
    window.history.pushState(null, '', '/projects/arvixa-ecommerce')
    const { unmount } = render(<Portfolio />)
    expect(screen.getByRole('heading', { level: 1, name: getProject('arvixa-ecommerce').title })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /GitHub Repository/ })).toHaveAttribute(
      'href',
      'https://github.com/Aamiruem/Shopping-Cart',
    )
    unmount()
    window.history.pushState(null, '', '/projects/does-not-exist')
    render(<Portfolio />)
    expect(screen.getByRole('heading', { name: 'Project not found' })).toBeInTheDocument()
  })
})
