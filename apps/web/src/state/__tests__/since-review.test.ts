import type { ChangedFile, SinceReviewed } from '@duck-diff/protocol'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../lib/api'
import { FILES, fakeApi, PATCH } from '../../test/fake-api'
import { createSession } from '../session'
import { createSinceReview, shownSince, withSince } from '../since-review'
import { createViewedStore } from '../viewed'

// What git prints for two blobs: named by their ids, not by the file's path.
const SINCE = 'diff --git a/2 b/3\nindex 2..3 100644\n--- a/2\n+++ b/3\n@@ -1,2 +1,2 @@\n b\n-old\n+new\n'

const LOCAL = { kind: 'local' } as const

function setup(answer: Api['sinceReviewed'], keepReviewed: Api['keepReviewed'] = async () => {}) {
  let files: ChangedFile[] = FILES
  const sinceReviewed = vi.fn(answer)
  const api = fakeApi({
    files: async () => files,
    diff: async () => new Response(PATCH).body as ReadableStream<Uint8Array>,
    sinceReviewed,
    keepReviewed,
  })
  const session = createSession(api, { kind: 'local' })
  const viewed = createViewedStore(null)
  const since = createSinceReview(api, session, viewed)
  const edit = (path: string, newSha: string) => {
    files = files.map((file) => (file.path === path ? { ...file, newSha } : file))
    return session.load(LOCAL)
  }
  const [a, b] = FILES as [ChangedFile, ChangedFile]
  return {
    session,
    viewed,
    since,
    sinceReviewed,
    edit,
    a,
    b,
    shown: () => withSince(since.get(), session.get().items),
    isShown: () => shownSince(since.get(), 'a.ts') !== null,
  }
}
const kept: Api['sinceReviewed'] = async (_target, files): Promise<SinceReviewed> =>
  files.map(({ to }) => ({ patch: SINCE, old: 'b\nold\n', to }))

describe('what changed since a review', () => {
  it('shows only the new changes of a file edited after it was viewed, under its own name', async () => {
    const { session, viewed, since, sinceReviewed, edit, a, shown, isShown } = setup(kept)
    await session.load({ kind: 'local' })
    viewed.toggle({ kind: 'local' }, a)
    expect(sinceReviewed).not.toHaveBeenCalled()
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(since.at('a.ts')?.diff).not.toBe('reading'))
    expect(sinceReviewed).toHaveBeenCalledWith({ kind: 'local' }, [{ path: 'a.ts', from: '2', to: '3' }])
    const [first, second] = shown()
    expect(first?.id).toBe(session.get().items[0]?.id)
    expect(first?.fileDiff.name).toBe('a.ts')
    expect(first?.fileDiff.additionLines).toContain('new\n')
    expect(isShown()).toBe(true)
    // The other file was never viewed and stays as it was.
    expect(second).toBe(session.get().items[1])
  })

  it('goes to the full diff and back, and starts over once the file is viewed again', async () => {
    const { session, viewed, since, edit, a, shown, isShown } = setup(kept)
    await session.load({ kind: 'local' })
    viewed.toggle({ kind: 'local' }, a)
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(isShown()).toBe(true))
    since.toggle('a.ts')
    expect(shown()[0]).toBe(session.get().items[0])
    // The choice holds while the file keeps changing.
    await edit('a.ts', '4')
    await vi.waitFor(() => expect(since.at('a.ts')?.diff).toBeTypeOf('object'))
    expect(isShown()).toBe(false)
    since.toggle('a.ts')
    expect(isShown()).toBe(true)
    since.toggle('a.ts')

    viewed.toggle({ kind: 'local' }, { ...a, newSha: '4' })
    expect(since.at('a.ts')).toBeNull()
    await edit('a.ts', '5')
    await vi.waitFor(() => expect(isShown()).toBe(true))
  })

  it('keeps the full diff when the reviewed version is gone or cannot be read', async () => {
    for (const answer of [async () => [null], async () => Promise.reject(new Error('offline'))]) {
      const { session, viewed, since, edit, a, shown, isShown } = setup(answer)
      await session.load({ kind: 'local' })
      viewed.toggle({ kind: 'local' }, a)
      await edit('a.ts', '3')
      await vi.waitFor(() => expect(since.at('a.ts')).toEqual({ from: '2', diff: null }))
      expect(isShown()).toBe(false)
      expect(shown()[0]).toBe(session.get().items[0])
    }
  })

  it('opens the full diff for a line the new changes do not show', async () => {
    const { session, viewed, since, edit, a, isShown } = setup(kept)
    await session.load({ kind: 'local' })
    viewed.toggle({ kind: 'local' }, a)
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(isShown()).toBe(true))
    since.showLine('a.ts', 'additions', 2)
    expect(isShown()).toBe(true)
    since.showLine('a.ts', 'additions', 40)
    expect(isShown()).toBe(false)
  })

  it('waits for the reviewed version to be kept before asking for what came after', async () => {
    let done: () => void = () => {}
    const keepReviewed = vi.fn(() => new Promise<void>((resolve) => (done = resolve)))
    const { session, viewed, sinceReviewed, edit, a, isShown } = setup(kept, keepReviewed)
    await session.load(LOCAL)
    viewed.toggle(LOCAL, a)
    expect(keepReviewed).toHaveBeenCalledWith(LOCAL, 'a.ts', '2')
    await edit('a.ts', '3')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sinceReviewed).not.toHaveBeenCalled()
    done()
    await vi.waitFor(() => expect(isShown()).toBe(true))
  })

  it('forgets a full diff chosen in an earlier review of the same content', async () => {
    const { session, viewed, since, edit, a, isShown } = setup(kept)
    await session.load(LOCAL)
    viewed.toggle(LOCAL, a)
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(isShown()).toBe(true))
    since.toggle('a.ts')
    viewed.toggle(LOCAL, { ...a, newSha: '3' })
    await edit('a.ts', '2')
    viewed.toggle(LOCAL, a)
    await edit('a.ts', '4')
    await vi.waitFor(() => expect(since.at('a.ts')?.diff).toBeTypeOf('object'))
    expect(isShown()).toBe(true)
  })

  it('marks viewed the version on screen while a newer one is still being read', async () => {
    let hold = false
    const order: string[] = []
    const slow: Api['sinceReviewed'] = (target, files) => {
      order.push(`compare with ${files[0]?.from}`)
      return hold ? new Promise(() => {}) : kept(target, files)
    }
    const keep: Api['keepReviewed'] = async (_target, _path, sha) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push(`kept ${sha}`)
    }
    const { session, viewed, since, edit, a, isShown } = setup(slow, keep)
    await session.load(LOCAL)
    viewed.toggle(LOCAL, a)
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(isShown()).toBe(true))
    const third = { ...a, newSha: '3' }
    expect(since.onScreen(third)).toBe(third)
    hold = true
    await edit('a.ts', '4')
    const fourth = { ...a, newSha: '4' }
    expect(isShown()).toBe(true)
    expect(since.onScreen(fourth).newSha).toBe('3')
    viewed.toggle(LOCAL, since.onScreen(fourth))
    // What came after the version seen is still to be reviewed.
    expect(since.at('a.ts')).toEqual({ from: '3', diff: 'reading' })
    // The full diff is always of the version listed.
    expect(since.onScreen(fourth)).toBe(fourth)
    await vi.waitFor(() => expect(order).toContain('compare with 3'))
    expect(order).toEqual(['kept 2', 'compare with 2', 'compare with 2', 'kept 3', 'compare with 3'])
  })

  it('never keeps the changes of one version as those of another', async () => {
    let read = '4'
    const racing: Api['sinceReviewed'] = async () => [{ patch: SINCE, old: 'b\nold\n', to: read }]
    const { session, viewed, since, sinceReviewed, edit, a, isShown } = setup(racing)
    await session.load(LOCAL)
    viewed.toggle(LOCAL, a)
    // Listed at 3, but already at 4 by the time git read it.
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(isShown()).toBe(true))
    expect(since.onScreen({ ...a, newSha: '3' }).newSha).toBe('4')
    await edit('a.ts', '4')
    expect(sinceReviewed).toHaveBeenCalledTimes(1)
    // Back at 3, it is read again rather than shown with what 4 held.
    read = '3'
    await edit('a.ts', '3')
    await vi.waitFor(() => expect(sinceReviewed).toHaveBeenCalledTimes(2))
  })

  it('keeps what one comparison answered out of another with the same versions', async () => {
    const STAGED = { kind: 'staged' } as const
    const answers = new Map<string, (since: SinceReviewed) => void>()
    const held: Api['sinceReviewed'] = (target) =>
      new Promise<SinceReviewed>((resolve) => void answers.set(target.kind, resolve))
    const since3 = { patch: SINCE, old: 'b\nold\n', to: '3' }
    // The working file was edited again, or while git read it: neither says anything about the index.
    for (const local of [{ ...since3, to: '4' }, null]) {
      answers.clear()
      const { session, viewed, since, edit, a } = setup(held)
      await session.load(LOCAL)
      viewed.toggle(LOCAL, a)
      viewed.toggle(STAGED, a)
      await edit('a.ts', '3')
      await vi.waitFor(() => expect(answers.has('local')).toBe(true))
      await session.load(STAGED)
      await vi.waitFor(() => expect(answers.has('staged')).toBe(true))
      answers.get('local')?.([local])
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(since.at('a.ts')?.diff).toBe('reading')
      answers.get('staged')?.([since3])
      await vi.waitFor(() => expect(since.at('a.ts')?.diff).toMatchObject({ to: '3' }))
    }
  })

  it('does not hold the changes of one comparison while another is read', async () => {
    const STAGED = { kind: 'staged' } as const
    const slow: Api['sinceReviewed'] = (target, files) =>
      target.kind === 'staged' ? new Promise(() => {}) : kept(target, files)
    const { session, viewed, since, edit, a, isShown } = setup(slow)
    await session.load(STAGED)
    viewed.toggle(STAGED, a)
    viewed.toggle(LOCAL, a)
    await edit('a.ts', '3')
    await session.load(STAGED)
    await session.load(LOCAL)
    await vi.waitFor(() => expect(isShown()).toBe(true))
    await session.load(STAGED)
    expect(since.at('a.ts')?.diff).toBe('reading')
  })
})
