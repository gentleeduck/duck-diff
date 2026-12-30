import type { ChangedFile, SinceReviewed } from '@duck-diff/protocol'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../lib/api'
import { FILES, fakeApi, PATCH } from '../../test/fake-api'
import { createSession } from '../session'
import { createSinceReview, shownSince, withSince } from '../since-review'
import { createViewedStore } from '../viewed'

// What git prints for two blobs: named by their ids, not by the file's path.
const SINCE = 'diff --git a/2 b/3\nindex 2..3 100644\n--- a/2\n+++ b/3\n@@ -1,2 +1,2 @@\n b\n-old\n+new\n'

function setup(answer: Api['sinceReviewed']) {
  let files: ChangedFile[] = FILES
  const sinceReviewed = vi.fn(answer)
  const api = fakeApi({
    files: async () => files,
    diff: async () => new Response(PATCH).body as ReadableStream<Uint8Array>,
    sinceReviewed,
  })
  const session = createSession(api, { kind: 'local' })
  const viewed = createViewedStore(null)
  const since = createSinceReview(api, session, viewed)
  const edit = (path: string, newSha: string) => {
    files = files.map((file) => (file.path === path ? { ...file, newSha } : file))
    return session.load({ kind: 'local' })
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
const kept = async (): Promise<SinceReviewed> => [{ patch: SINCE, old: 'b\nold\n' }]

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
})
