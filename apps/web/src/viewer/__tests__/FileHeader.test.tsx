import type { ChangedFile } from '@duck-diff/protocol'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { FileHeader } from '../FileHeader'

const file = (over: Partial<ChangedFile>): ChangedFile => ({
  path: 'b.ts',
  oldPath: null,
  status: 'modified',
  additions: 3,
  deletions: 1,
  binary: false,
  oldSha: 'o',
  newSha: 'n',
  ...over,
})

const header = (changed: ChangedFile, review?: ComponentProps<typeof FileHeader>['review']) =>
  render(
    <FileHeader path={changed.path} file={changed} collapsed={false} onToggle={() => {}} review={review}>
      <button type="button">Open</button>
    </FileHeader>,
  )

describe('file header', () => {
  it('counts the lines a file changed', () => {
    header(file({}))
    expect(screen.getByText('+3')).toBeTruthy()
    expect(screen.getByText('-1')).toBeTruthy()
  })

  it('leaves out +0 -0 when no line changed, as the note says why', () => {
    header(file({ status: 'renamed', oldPath: 'a.ts', additions: 0, deletions: 0 }))
    expect(screen.getByTitle('Renamed without changes')).toBeTruthy()
    expect(screen.queryByText('+0')).toBeNull()
    expect(screen.queryByText('-0')).toBeNull()
  })

  it('says a file changed since its review, counts what is new and goes to the full diff', () => {
    const toggle = vi.fn()
    header(file({}), { since: { additions: 7, deletions: 0 }, toggle })
    expect(screen.getByText('Changed since review')).toBeTruthy()
    expect(screen.getByText('+7')).toBeTruthy()
    expect(screen.queryByText('+3')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show the full diff' }))
    expect(toggle).toHaveBeenCalledOnce()
  })

  it('goes back from the full diff to what is new', () => {
    const toggle = vi.fn()
    header(file({}), { since: null, toggle })
    expect(screen.getByText('+3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show only what changed since your review' }))
    expect(toggle).toHaveBeenCalledOnce()
  })

  it('offers nothing to switch to when the reviewed version was not kept', () => {
    header(file({}), { since: null })
    expect(screen.getByText('Changed since review')).toBeTruthy()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).not.toContain('Only new')
  })
})
