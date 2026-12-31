import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILES, fakeApi, PATCH } from '../../test/fake-api'
import { createSession, ownFiles } from '../session'

describe('session', () => {
  afterEach(() => void vi.useRealTimers())

  it('draws the diff that came with the page before asking for anything', () => {
    let asked = 0
    const api = fakeApi({
      files: async () => {
        asked++
        return FILES
      },
    })
    const session = createSession(api, { kind: 'local' }, { key: 'local', files: FILES, patch: PATCH })
    expect(session.get().status).toBe('ready')
    expect(session.get().items.map((item) => item.id)).toEqual(['diff:a.ts', 'diff:b.ts'])
    expect(session.get().items[0]?.fileDiff.cacheKey).toBe('a.ts:1:2')
    expect(asked).toBe(0)
    // A seed for another comparison is not this one.
    expect(createSession(api, { kind: 'staged' }, { key: 'local', files: FILES, patch: PATCH }).get().status).toBe(
      'idle',
    )
  })

  it('loads files and items for a target', async () => {
    const session = createSession(fakeApi(), { kind: 'local' })
    await session.load({ kind: 'staged' })
    const state = session.get()
    expect(state.status).toBe('ready')
    expect(state.target).toEqual({ kind: 'staged' })
    expect(state.files.map((f) => f.path)).toEqual(['a.ts', 'b.ts'])
    expect(state.items.map((i) => i.id)).toEqual(['diff:a.ts', 'diff:b.ts'])
    expect(state.items[0]?.fileDiff.cacheKey).toBe('a.ts:1:2')
  })

  it('reports errors', async () => {
    const session = createSession(
      fakeApi({
        files: async () => {
          throw new Error('boom')
        },
      }),
      { kind: 'local' },
    )
    await session.load({ kind: 'local' })
    expect(session.get()).toMatchObject({ status: 'error', error: 'boom' })
  })

  it('shows no files for a comparison that fails, rather than the files of the one before', async () => {
    const session = createSession(
      fakeApi({
        files: async (target) => {
          if (target.kind === 'staged') throw new Error('nope is not a branch, tag or commit in this repo')
          return FILES
        },
      }),
      { kind: 'local' },
    )
    await session.load({ kind: 'local' })
    expect(session.get().files.length).toBe(2)
    await session.load({ kind: 'staged' })
    expect(session.get()).toMatchObject({ status: 'error', files: [], items: [] })
  })

  it('has no files of its own while a comparison opens, even over one still streaming', async () => {
    let answer: (files: typeof FILES) => void = () => {}
    const session = createSession(
      fakeApi({
        files: async (target) =>
          target.kind === 'staged' ? new Promise<typeof FILES>((resolve) => (answer = resolve)) : FILES,
        diff: async (target) =>
          target.kind === 'staged'
            ? (new Response(PATCH).body as ReadableStream<Uint8Array>)
            : new ReadableStream<Uint8Array>({
                start: (controller) => controller.enqueue(new TextEncoder().encode(PATCH)),
              }),
      }),
      { kind: 'local' },
    )
    void session.load({ kind: 'local' })
    await expect.poll(() => session.get().streaming).toBe(true)
    expect(ownFiles(session.get())).toBe(FILES)
    const opening = session.load({ kind: 'staged' })
    expect(session.get().files).toBe(FILES)
    expect(ownFiles(session.get())).toBeNull()
    const staged = FILES.slice(0, 1)
    answer(staged)
    await opening
    expect(ownFiles(session.get())).toBe(staged)
  })

  it('drops a load that a newer load replaced', async () => {
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    const session = createSession(
      fakeApi({
        files: async (target) => {
          if (target.kind === 'staged') await slow
          return target.kind === 'staged' ? [] : FILES
        },
      }),
      { kind: 'local' },
    )
    const first = session.load({ kind: 'staged' })
    await session.load({ kind: 'unstaged' })
    release()
    await first
    expect(session.get().target).toEqual({ kind: 'unstaged' })
    expect(session.get().files.length).toBe(2)
  })
  it('publishes items while the stream is still arriving', async () => {
    const encoder = new TextEncoder()
    let push: (text: string) => void = () => {}
    let end: () => void = () => {}
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (text) => controller.enqueue(encoder.encode(text))
        end = () => controller.close()
      },
    })
    const session = createSession(fakeApi({ diff: async () => body }), { kind: 'local' })
    const seen: number[] = []
    session.subscribe(() => seen.push(session.get().items.length))
    const loading = session.load({ kind: 'local' })
    const [first = '', second = ''] = PATCH.split(/(?=diff --git a\/b)/)
    await new Promise((resolve) => setTimeout(resolve, 0))
    push(first)
    push(second.slice(0, 12))
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(session.get().streaming).toBe(true)
    expect(session.get().items.map((i) => i.id)).toEqual(['diff:a.ts'])
    push(second.slice(12))
    end()
    await loading
    expect(session.get().streaming).toBe(false)
    expect(session.get().items.map((i) => i.id)).toEqual(['diff:a.ts', 'diff:b.ts'])
    expect(seen.some((count) => count === 1)).toBe(true)
  })
  it('leaves the error alone when the stream breaks with a batch of files still waiting', async () => {
    const encoder = new TextEncoder()
    let sent = false
    const session = createSession(
      fakeApi({
        diff: async () =>
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent) return controller.error(new Error('cut off'))
              sent = true
              // The third header lets the second file through, which waits for the next batch.
              controller.enqueue(encoder.encode(`${PATCH}diff --git a/c.ts b/c.ts\n`))
            },
          }),
      }),
      { kind: 'local' },
    )
    await session.load({ kind: 'local' })
    const failed = session.get()
    expect(failed).toMatchObject({ status: 'error', error: 'cut off' })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(session.get()).toBe(failed)
  })

  it('publishes a long stream in a few growing batches, not every file again each 50 ms', async () => {
    vi.useFakeTimers()
    const encoder = new TextEncoder()
    const file = (i: number) =>
      `diff --git a/f${i}.ts b/f${i}.ts\nindex 1..2 100644\n--- a/f${i}.ts\n+++ b/f${i}.ts\n@@ -1 +1 @@\n-a\n+b\n`
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let i = 0; i < 60; i++) {
          controller.enqueue(encoder.encode(file(i)))
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        controller.close()
      },
    })
    const session = createSession(fakeApi({ diff: async () => body }), { kind: 'local' })
    const published: number[] = []
    session.subscribe(() => {
      if (session.get().streaming) published.push(session.get().items.length)
    })
    const loading = session.load({ kind: 'local' })
    await vi.advanceTimersByTimeAsync(2000)
    await loading
    expect(session.get().items).toHaveLength(60)
    expect(published[0]).toBe(1)
    expect(published.length).toBeLessThanOrEqual(5)
  })

  // Generated bundles can hold megabytes in a few thousand lines, which no one reads in a diff.
  it('folds a file whose patch is huge even when it has few lines', async () => {
    const huge = `diff --git a/b.ts b/b.ts\nindex 3..4 100644\n--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-${'c'.repeat(2 << 20)}\n+d\n`
    const patch = PATCH.split(/(?=diff --git a\/b)/)[0] + huge
    const session = createSession(
      fakeApi({
        diff: async () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(patch))
              controller.close()
            },
          }),
      }),
      { kind: 'local' },
    )
    await session.load({ kind: 'local' })
    expect(session.get().items.map((item) => [item.id, Boolean(item.collapsed)])).toEqual([
      ['diff:a.ts', false],
      ['diff:b.ts', true],
    ])
  })

  it('keeps unchanged items identical across a reload so the viewer skips them', async () => {
    let files = FILES
    const session = createSession(fakeApi({ files: async () => files }), { kind: 'local' })
    await session.load({ kind: 'local' })
    const [a1, b1] = session.get().items
    files = FILES.map((file) => (file.path === 'b.ts' ? { ...file, newSha: '3' } : file))
    await session.reload()
    const [a2, b2] = session.get().items
    expect(a2).toBe(a1)
    expect(b2).not.toBe(b1)
  })
})

describe('session cache', () => {
  function counting() {
    const asked: string[] = []
    const api = fakeApi({
      files: async (target) => {
        asked.push(target.kind === 'commit' ? `commit:${target.sha}` : target.kind)
        return FILES
      },
    })
    return { asked, api }
  }

  it('shows a commit seen before at once and never reads it again', async () => {
    const { asked, api } = counting()
    const session = createSession(api, { kind: 'local' })
    await session.load({ kind: 'local' })
    await session.load({ kind: 'commit', sha: 'abc1234' })
    const first = session.get().items
    await session.load({ kind: 'local' })
    const back = session.load({ kind: 'commit', sha: 'abc1234' })
    // Ready before the promise settles: nothing is fetched.
    expect(session.get()).toMatchObject({ status: 'ready', target: { kind: 'commit', sha: 'abc1234' } })
    expect(session.get().items).toBe(first)
    await back
    expect(asked.filter((entry) => entry === 'commit:abc1234')).toHaveLength(1)
  })

  it('shows the working tree from memory, then refreshes it in one step', async () => {
    const { asked, api } = counting()
    const session = createSession(api, { kind: 'local' })
    await session.load({ kind: 'local' })
    await session.load({ kind: 'commit', sha: 'abc1234' })
    const states: string[] = []
    const stop = session.subscribe(() => states.push(`${session.get().status}:${session.get().items.length}`))
    await session.load({ kind: 'local' })
    stop()
    expect(asked.filter((entry) => entry === 'local')).toHaveLength(2)
    // Never loading, never a half list: the cached diff, then the refreshed one.
    expect(states.every((state) => state === 'ready:2')).toBe(true)
  })
})

describe('session prefetch', () => {
  it('reads a diff ahead so opening it later needs nothing', async () => {
    const asked: string[] = []
    const api = fakeApi({
      files: async (target) => {
        asked.push(target.kind)
        return FILES
      },
    })
    const session = createSession(api, { kind: 'local' })
    await session.load({ kind: 'local' })
    session.prefetch({ kind: 'commit', sha: 'abc1234' })
    session.prefetch({ kind: 'local' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(asked).toEqual(['local', 'commit'])
    void session.load({ kind: 'commit', sha: 'abc1234' })
    expect(session.get()).toMatchObject({ status: 'ready', target: { kind: 'commit', sha: 'abc1234' } })
    expect(session.get().items).toHaveLength(2)
    expect(asked).toEqual(['local', 'commit'])
  })
})
