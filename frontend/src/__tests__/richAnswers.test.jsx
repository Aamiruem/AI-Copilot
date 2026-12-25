import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown, videoOf } from '../components/Markdown'
import { appPasswordProblem } from '../views/altron/MailConnect'

describe('Gmail app password check', () => {
  const me = 'aamirhussainazad786@gmail.com'
  it('refuses the normal password even when it is 16 letters', () => {
    expect(appPasswordProblem('Aamirhussainazad', me)).toMatch(/name in your email/)
    expect(appPasswordProblem('Sunflowersummers', 'x@gmail.com')).toMatch(/small letters/)
    expect(appPasswordProblem('pass1234', me)).toMatch(/normal Google password/)
    expect(appPasswordProblem('abcd efgh', me)).toMatch(/8 of 16/)
  })
  it('accepts a real app password', () => {
    expect(appPasswordProblem('qwer tyui opas dfgh', me)).toBe('')
    expect(appPasswordProblem('', me)).toBe('')
  })
})

describe('videos in answers', () => {
  it('finds YouTube and video-file links that stand alone', () => {
    expect(videoOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toMatchObject({ youtube: 'dQw4w9WgXcQ' })
    expect(videoOf('[How it works](https://youtu.be/dQw4w9WgXcQ)')).toMatchObject({
      youtube: 'dQw4w9WgXcQ',
      title: 'How it works',
    })
    expect(videoOf('https://cdn.example.com/demo.mp4')).toMatchObject({ file: 'https://cdn.example.com/demo.mp4' })
    expect(videoOf('See https://youtu.be/dQw4w9WgXcQ for more')).toBeNull()
    expect(videoOf('https://example.com/page')).toBeNull()
  })
  it('plays a YouTube link through the privacy-enhanced player', () => {
    const { container } = render(<Markdown text={'Watch this:\n\nhttps://youtu.be/dQw4w9WgXcQ'} />)
    expect(container.querySelector('iframe').getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    )
  })
})
