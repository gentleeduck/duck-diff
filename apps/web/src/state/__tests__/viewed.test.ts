import type { ChangedFile, DiffTarget } from '@duck-diff/protocol'
import { describe, expect, it } from 'vitest'
import { createViewedStore, reviewedBefore, viewedPaths } from '../viewed'

const UNSTAGED: DiffTarget = { kind: 'unstaged' }
const file = (path: string, newSha = 'n1'): ChangedFile => ({
  path,
  oldPath: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  binary: false,
  oldSha: 'o1',
  newSha,
})

function memory() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  }
}

describe('viewed files', () => {
  it('toggles a file on one target only', () => {
    const viewed = createViewedStore(memory())
    viewed.toggle(UNSTAGED, file('a.ts'))
    expect(viewedPaths(viewed.get(), UNSTAGED, [file('a.ts'), file('b.ts')])).toEqual(new Set(['a.ts']))
    expect(viewedPaths(viewed.get(), { kind: 'staged' }, [file('a.ts')])).toEqual(new Set())
    viewed.toggle(UNSTAGED, file('a.ts'))
    expect(viewedPaths(viewed.get(), UNSTAGED, [file('a.ts')])).toEqual(new Set())
  })

  it('keeps each repository its own marks, starting from the list they all shared before', () => {
    const storage = memory()
    storage.setItem('duck-diff:viewed', JSON.stringify({ unstaged: ['a.ts@n1'] }))
    const first = createViewedStore(storage)
    first.restore('/one')
    expect(viewedPaths(first.get(), UNSTAGED, [file('a.ts')])).toEqual(new Set(['a.ts']))
    first.toggle(UNSTAGED, file('b.ts'))
    const second = createViewedStore(storage)
    second.restore('/two')
    second.toggle(UNSTAGED, file('a.ts'))
    expect(viewedPaths(second.get(), UNSTAGED, [file('a.ts'), file('b.ts')])).toEqual(new Set())
    // Back in the first repository after a restart, its marks are as they were left.
    const again = createViewedStore(storage)
    again.restore('/one')
    expect(viewedPaths(again.get(), UNSTAGED, [file('a.ts'), file('b.ts')])).toEqual(new Set(['a.ts', 'b.ts']))
  })

  it('forgets a file once its content changes', () => {
    const viewed = createViewedStore(memory())
    viewed.toggle(UNSTAGED, file('a.ts', 'n1'))
    expect(viewedPaths(viewed.get(), UNSTAGED, [file('a.ts', 'n2')])).toEqual(new Set())
  })

  it('survives a reload and ignores broken storage', () => {
    const storage = memory()
    createViewedStore(storage).toggle(UNSTAGED, file('a.ts'))
    expect(viewedPaths(createViewedStore(storage).get(), UNSTAGED, [file('a.ts')])).toEqual(new Set(['a.ts']))
    storage.setItem('duck-diff:viewed', '{nope')
    expect(createViewedStore(storage).get()).toEqual({})
  })

  it('says which files changed after they were viewed, and what they were viewed at', () => {
    const viewed = createViewedStore(memory())
    viewed.toggle(UNSTAGED, file('a.ts', 'n1'))
    viewed.toggle(UNSTAGED, file('b@2.ts', 'n1'))
    const files = [file('a.ts', 'n2'), file('b@2.ts', 'n1'), file('never.ts', 'n9')]
    expect(reviewedBefore(viewed.get(), UNSTAGED, files)).toEqual(new Map([['a.ts', 'n1']]))
    expect(reviewedBefore(viewed.get(), { kind: 'staged' }, files)).toEqual(new Map())
  })

  it('counts a file as plainly changed when the version viewed is now its base', () => {
    const viewed = createViewedStore(memory())
    viewed.toggle(UNSTAGED, file('a.ts', 'n1'))
    // Committed as viewed, then edited: the whole diff is what is new.
    expect(reviewedBefore(viewed.get(), UNSTAGED, [{ ...file('a.ts', 'n2'), oldSha: 'n1' }])).toEqual(new Map())
  })

  it('keeps the mark of a file whose name another one starts with', () => {
    const viewed = createViewedStore(memory())
    viewed.toggle(UNSTAGED, file('a@b.ts'))
    viewed.toggle(UNSTAGED, file('a'))
    expect(viewedPaths(viewed.get(), UNSTAGED, [file('a@b.ts'), file('a')])).toEqual(new Set(['a@b.ts', 'a']))
  })

  it('hands over each file as it is marked, not as it is unmarked', () => {
    const marked: string[] = []
    const viewed = createViewedStore(memory())
    viewed.onMark((target, { path, newSha }) => marked.push(`${target.kind} ${path} ${newSha}`))
    viewed.toggle(UNSTAGED, file('a.ts', 'n1'))
    viewed.toggle(UNSTAGED, file('a.ts', 'n1'))
    viewed.toggle(UNSTAGED, file('a.ts', 'n2'))
    expect(marked).toEqual(['unstaged a.ts n1', 'unstaged a.ts n2'])
  })
})
