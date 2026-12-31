import { describe, expect, it } from 'vitest'
import { addText, textFor } from '../full-text'

const text = (sha: string) => ({ sha, lines: [`text of ${sha}`] })

describe('the text behind unchanged lines', () => {
  it('is that of the version on screen, not of a newer one read already', () => {
    const texts = addText(addText(undefined, text('b')), text('c'))
    expect(textFor(texts, 'b', 'c')).toEqual(text('b'))
    expect(textFor(texts, 'c', 'c')).toEqual(text('c'))
  })

  it('stays what it was while the text of a version just listed is read', () => {
    expect(textFor([text('b')], 'c', 'c')).toEqual(text('b'))
  })

  it('is missing when only another version than the one on screen was read', () => {
    expect(textFor([text('c')], 'b', 'c')).toBeUndefined()
    expect(textFor([text('b')], 'c', 'b')).toBeUndefined()
    expect(textFor(undefined, 'b', 'b')).toBeUndefined()
  })

  it('keeps the last two versions, each once', () => {
    const texts = ['a', 'b', 'c', 'b'].reduce<ReturnType<typeof addText>>((all, sha) => addText(all, text(sha)), [])
    expect(texts.map(({ sha }) => sha)).toEqual(['b', 'c'])
  })
})
