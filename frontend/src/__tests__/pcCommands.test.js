import { describe, expect, it } from 'vitest'
import { pcCommand, pcPlan } from '../views/jarvis/pcCommands'

const at = { at: true }
describe('words that control this PC', () => {
  it.each([
    ['set the volume to 40', { do: 'level', what: 'volume', value: 40 }],
    ['Volume 65 percent', { do: 'level', what: 'volume', value: 65 }],
    ['set brightness to 70%', { do: 'level', what: 'brightness', value: 70 }],
    ['full brightness', { do: 'level', what: 'brightness', value: 100 }],
    ['increase the brightness', { do: 'level', what: 'brightness', by: 20 }],
    ['turn down the volume by 15', { do: 'level', what: 'volume', by: -15 }],
    ['make the screen darker', { do: 'level', what: 'brightness', by: -20 }],
    ['the screen is too bright', { do: 'level', what: 'brightness', by: -20 }],
    ['brightness kam karo', { do: 'level', what: 'brightness', by: -20 }],
    ['turn off Wi-Fi', { do: 'radio', what: 'wifi', on: false }],
    ['turn bluetooth on', { do: 'radio', what: 'bluetooth', on: true }],
    ['bluetooth band karo', { do: 'radio', what: 'bluetooth', on: false }],
    ['switch to Chrome window', { do: 'focus', name: 'Chrome' }],
    ['open my AI project', { do: 'project', name: 'AI' }],
    ['load my project', { do: 'project', name: '' }],
    ['start my development server', { do: 'server', kind: 'any', project: '' }],
    ['start the back end server of my shop project', { do: 'server', kind: 'backend', project: 'shop' }],
    ['stop the server', { do: 'stopserver' }],
    ['run git status', { do: 'term', command: 'git status' }],
    ['create a new project folder', { do: 'folder', name: 'New project', folder: 'documents' }],
    ['create a folder called Trip photos on my desktop', { do: 'folder', name: 'Trip photos', folder: 'desktop' }],
    ['make a new folder in downloads', { do: 'folder', name: 'New folder', folder: 'downloads' }],
    ['Hey Jarvis, check my system performance.', { do: 'check' }],
    ['what devices are connected?', { do: 'devices' }],
    ['explain the error on my screen', { do: 'screen', question: 'explain the error on my screen' }],
  ])('%s', (said, cmd) => expect(pcCommand(said)).toEqual(cmd))

  it('finds files the way people ask for them', () => {
    expect(pcCommand('search my PC for Python files')).toMatchObject({ do: 'find', q: '', ext: 'py' })
    expect(pcCommand('find the latest downloaded PDF')).toMatchObject({
      do: 'find',
      q: '',
      kind: 'pdf',
      folder: 'downloads',
    })
    expect(pcCommand('find invoice files in documents')).toMatchObject({
      do: 'find',
      q: 'invoice',
      folder: 'documents',
    })
    expect(pcCommand('open the latest screenshot')).toMatchObject({ do: 'openlatest', q: 'screenshot', kind: 'image' })
    expect(pcCommand('open my last downloaded pdf')).toMatchObject({
      do: 'openlatest',
      kind: 'pdf',
      folder: 'downloads',
    })
  })

  it.each([
    'find the largest files in Downloads',
    'find duplicate photos',
    'find me a good restaurant',
    'show my tasks',
    'show me the weather',
    'open YouTube',
    'volume up',
    'increase the volume',
    'start my day',
    'open the latest news',
    'switch to Hindi',
    'go to sleep',
    'undo that',
    'open 2',
    'show my reports',
    'what is a project',
  ])('leaves “%s” to the rest of JARVIS', (said) => expect(pcCommand(said)).toBeNull())

  it('knows short words only while the page is open', () => {
    expect(pcCommand('open 2', at)).toEqual({ do: 'openfile', n: 2 })
    expect(pcCommand('open the second one', at)).toEqual({ do: 'openfile', n: 2 })
    expect(pcCommand('rename 1 to March bill', at)).toEqual({ do: 'rename', n: 1, name: 'March bill' })
    expect(pcCommand('move file 3 to my documents', at)).toEqual({ do: 'move', n: 3, to: 'documents' })
    expect(pcCommand('show files', at)).toEqual({ do: 'view', value: 'files' })
    expect(pcCommand('undo that', at)).toEqual({ do: 'undo' })
  })

  it('does a whole sentence step by step, or none of it', () => {
    expect(pcPlan('Hey JARVIS, open VS Code, load my project and start the backend')).toEqual([
      { do: 'project', name: '' },
      { do: 'server', kind: 'backend', project: '' },
    ])
    expect(pcPlan('set volume to 30 and open notepad').map((s) => s.do)).toEqual(['level', 'hands'])
    expect(pcPlan('set volume to 30 and order a pizza')).toBeNull()
    expect(pcPlan('open notepad and type hello')).toBeNull() // the mouse and keyboard steps are JARVIS's hands
    expect(pcPlan('create a folder called salt and pepper')).toEqual([
      { do: 'folder', name: 'salt and pepper', folder: 'documents' },
    ])
  })
})
