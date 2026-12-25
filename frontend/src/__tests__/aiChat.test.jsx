import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { attachmentActions } from '../components/chat/ChatComposer'
import { activityLabel } from '../components/chat/ChatMessage'
import { useConfirm } from '../components/chat/ChatModal'
import { ModelSelector } from '../components/chat/ModelSelector'
import { ToolsPanel } from '../components/chat/ToolsPanel'
import { WelcomeScreen } from '../components/chat/WelcomeScreen'
import { extractSources, groupByDate } from '../lib/chatHistory'
import { MODES, TOOLS } from '../lib/chatModes'
import { FEATURES, SUGGESTIONS } from '../lib/chatSuggestions'
import { emptyTrace } from '../lib/events'
import { NovaAI } from '../views/NovaAI'

describe('chat history helpers', () => {
  it('groups conversations by last activity', () => {
    const now = new Date(2026, 11, 3, 15, 0)
    const at = (days, h = 10) => new Date(2026, 11, 3 - days, h).toISOString()
    const groups = groupByDate(
      [
        { id: 'a', updated_at: at(0) },
        { id: 'b', updated_at: at(1) },
        { id: 'c', updated_at: at(4) },
        { id: 'd', updated_at: at(20) },
        { id: 'e', updated_at: at(90) },
        { id: 'f', updated_at: at(0, 1) },
      ],
      now,
    )
    expect(groups.map(([label, rows]) => [label, rows.map((r) => r.id)])).toEqual([
      ['Today', ['a', 'f']],
      ['Yesterday', ['b']],
      ['Previous 7 days', ['c']],
      ['Previous 30 days', ['d']],
      ['Older', ['e']],
    ])
    expect(groupByDate([], now)).toEqual([])
  })

  it('finds the real sources an answer cites, never code or non-http links', () => {
    const text = [
      'See [the docs](https://example.com/docs) and https://www.python.org/about/.',
      'Again https://example.com/docs and [x](javascript:alert(1)).',
      '```',
      'curl https://inside-code.example',
      '```',
    ].join('\n')
    expect(extractSources(text)).toEqual([
      { url: 'https://example.com/docs', host: 'example.com', title: 'the docs' },
      { url: 'https://www.python.org/about/', host: 'python.org', title: 'python.org' },
    ])
  })
})

describe('attachment quick actions', () => {
  it('offers actions that match what is attached and ready', () => {
    const ready = (kind, name) => ({ kind, name, status: 'ready' })
    expect(attachmentActions([])).toEqual([])
    expect(attachmentActions([{ kind: 'image', name: 'a.png', status: 'reading' }])).toEqual([])
    const imgs = attachmentActions([ready('image', 'a.png'), ready('image', 'b.png')]).map(([l]) => l)
    expect(imgs[0]).toBe('Compare these images')
    expect(attachmentActions([ready('doc', 'sales.csv')]).map(([l]) => l)).toContain('Analyze the data')
    expect(attachmentActions([ready('audio', 'note.webm')]).map(([l]) => l)).toContain('Transcribe')
  })
})

describe('activity label (only real run state)', () => {
  const trace = (patch) => ({ ...emptyTrace(), ...patch })
  it('follows streaming, tools, agents and phases', () => {
    expect(activityLabel({ trace: trace({}), streaming: 'Hi' })).toBe('Generating your response…')
    expect(activityLabel({ trace: trace({ tools: [{ tool: 'web_search', status: 'running' }] }), streaming: '' })).toBe(
      'Searching available sources…',
    )
    expect(activityLabel({ trace: trace({ tools: [{ tool: 'run_python', status: 'running' }] }) })).toBe(
      'Running code…',
    )
    expect(activityLabel({ trace: trace({ tools: [{ tool: 'send_email', status: 'approval' }] }) })).toBe(
      'Waiting for your approval to use send_email…',
    )
    expect(activityLabel({ trace: trace({ steps: [{ agent: 'research', status: 'running' }] }) })).toBe(
      'research is working…',
    )
    expect(activityLabel({ trace: trace({ phase: 'receive' }), hadFiles: true })).toBe('Analyzing uploaded files…')
    expect(activityLabel({ trace: trace({ phase: 'understand' }) })).toBe('Understanding your question…')
  })
})

describe('modes and tools', () => {
  it('keeps mode ids unique and in sync with the backend list', () => {
    const backend = [
      'quick',
      'deep',
      'research',
      'learning',
      'coding',
      'problem',
      'homework',
      'math',
      'data',
      'creative',
      'business',
      'troubleshoot',
      'document',
      'personal',
      'agentic',
      'vision',
      'deepresearch',
      'translate',
      'diagram',
      'run_code',
      'writer',
    ]
    const ids = MODES.map((m) => m.id).filter(Boolean)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...ids].sort()).toEqual([...backend].sort())
    for (const t of TOOLS) if (t.mode) expect(ids).toContain(t.mode)
    for (const s of [...FEATURES, ...SUGGESTIONS]) if (s.mode) expect(ids).toContain(s.mode)
    expect(SUGGESTIONS).toHaveLength(8)
    expect(FEATURES.map((f) => f.title)).toEqual(['Ask anything', 'Create anything', 'Analyze files', 'Write code'])
  })

  it('shows a tool as available only when the server says so', () => {
    const caps = {
      tools: Object.fromEntries(TOOLS.map((t) => [t.cap, { available: true, detail: '', setup: '' }])),
    }
    caps.tools.image_generation = { available: false, detail: 'Not connected', setup: 'No provider connected.' }
    const onTool = vi.fn()
    render(<ToolsPanel caps={caps} mode="" onTool={onTool} useKnowledge setUseKnowledge={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }))
    const imageGen = screen.getByText('Image generation').closest('button')
    expect(imageGen).toBeDisabled()
    expect(screen.getByText('No provider connected.')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Web search').closest('button'))
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ id: 'web', mode: 'research' }), 'mode')
  })
})

describe('model selector', () => {
  it('groups only the configured models and reports the model status', () => {
    const caps = {
      model: {
        available: true,
        provider: 'ollama',
        default: 'llama3.1:8b',
        models: [
          { id: 'llama3.1:8b', source: 'default', kind: 'advanced' },
          { id: 'qwen2.5:1.5b', source: 'local', kind: 'fast' },
          { id: 'llava:7b', source: 'local', kind: 'vision' },
        ],
      },
    }
    const setModel = vi.fn()
    render(<ModelSelector caps={caps} model="" setModel={setModel} />)
    fireEvent.click(screen.getByRole('button', { name: /AI model: Smart Auto/ }))
    const list = screen.getByRole('listbox')
    expect(within(list).getByText('Connected · ollama')).toBeInTheDocument()
    expect(within(list).getByRole('group', { name: 'Fast AI' })).toBeInTheDocument()
    expect(within(list).getByRole('group', { name: 'Vision AI' })).toBeInTheDocument()
    expect(within(list).queryByRole('group', { name: 'Reasoning AI' })).toBeNull() // nothing configured
    fireEvent.click(within(list).getByText('llava:7b'))
    expect(setModel).toHaveBeenCalledWith('llava:7b')
  })

  it('says so when no model is configured', () => {
    render(<ModelSelector caps={{ model: { available: false, models: [] } }} model="" setModel={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /AI model/ }))
    expect(screen.getByText(/No language model is configured/)).toBeInTheDocument()
  })
})

describe('welcome screen', () => {
  it('feature and suggestion cards start the matching prompt and mode', () => {
    const onStart = vi.fn()
    const { rerender } = render(
      <WelcomeScreen name="Asha" onStart={onStart} recent={[]} onOpenConversation={() => {}} />,
    )
    expect(screen.queryByText('What would you like to do?')).toBeNull() // starting points are off by default
    rerender(<WelcomeScreen name="Asha" onStart={onStart} recent={[]} onOpenConversation={() => {}} showSuggestions />)
    expect(screen.getByText('How can I help you today?', { exact: false })).toBeInTheDocument()
    fireEvent.click(screen.getByText('Write code'))
    expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: 'Build a Python application.' }))
    fireEvent.click(screen.getByText('Analyze my data'))
    expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'data', pick: 'data' }))
  })

  it('offers the real recent chats and can hide suggestions', () => {
    const open = vi.fn()
    render(
      <WelcomeScreen
        onStart={() => {}}
        recent={[{ id: 'c1', title: 'Goa trip', updated_at: new Date().toISOString() }]}
        onOpenConversation={open}
        showSuggestions={false}
      />,
    )
    fireEvent.click(screen.getByText('Goa trip'))
    expect(open).toHaveBeenCalledWith('c1')
    expect(screen.queryByText('What would you like to do?')).toBeNull()
  })
})

describe('Nova AI starters', () => {
  it('prepares grounded research and agentic tasks with knowledge enabled', () => {
    render(<NovaAI go={() => {}} health="online" />)
    const input = screen.getByRole('textbox', { name: 'Message Nova' })
    const knowledge = screen.getByRole('switch', { name: /Knowledge retrieval/ })
    const agentic = screen.getByRole('switch', { name: /Agentic workflow/ })

    fireEvent.click(screen.getByRole('button', { name: /Ask my knowledge base/ }))
    expect(knowledge).toHaveAttribute('aria-checked', 'true')
    expect(agentic).toHaveAttribute('aria-checked', 'false')
    expect(input.value).toContain('citations')

    fireEvent.click(screen.getByRole('button', { name: /Start an agentic task/ }))
    expect(knowledge).toHaveAttribute('aria-checked', 'true')
    expect(agentic).toHaveAttribute('aria-checked', 'true')
    expect(input.value).toContain('Goal:')
  })
})

describe('confirmation dialog', () => {
  function Harness({ onResult }) {
    const [dialog, confirm] = useConfirm()
    return (
      <>
        <button
          onClick={async () => onResult(await confirm({ title: 'Delete chat?', body: 'Gone forever.', danger: true }))}
        >
          ask
        </button>
        {dialog}
      </>
    )
  }
  it('resolves true on confirm and false on Escape', async () => {
    const onResult = vi.fn()
    render(<Harness onResult={onResult} />)
    fireEvent.click(screen.getByText('ask'))
    expect(screen.getByRole('alertdialog', { name: 'Delete chat?' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('Confirm'))
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(true))
    fireEvent.click(screen.getByText('ask'))
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(false))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
