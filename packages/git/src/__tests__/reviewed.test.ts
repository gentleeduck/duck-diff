import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DiffTarget } from '@duck-diff/protocol'
import { createRepo, type TestRepo } from '@duck-diff/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diffSinceReviewed, keepReviewed, listFiles } from '../index'

const LOCAL: DiffTarget = { kind: 'local' }

describe('reviewed versions', () => {
  let repo: TestRepo
  let home: string
  beforeEach(() => {
    repo = createRepo()
    home = mkdtempSync(join(tmpdir(), 'duck-diff-reviewed-'))
    repo.write('a.ts', 'one\ntwo\nthree\n')
    repo.commit('base')
  })
  afterEach(() => {
    repo.cleanup()
    rmSync(home, { recursive: true, force: true })
  })

  const shaOf = async (path: string, target: DiffTarget = LOCAL) =>
    (await listFiles(repo.path, target)).find((file) => file.path === path)?.newSha ?? ''

  it('diffs the working tree against the version reviewed, not the base', async () => {
    repo.write('a.ts', 'one\nTWO\nthree\n')
    const from = await shaOf('a.ts')
    expect(await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha: from }, home)).toBe(true)
    repo.write('a.ts', 'one\nTWO\nthree\nfour\n')
    const since = await diffSinceReviewed(repo.path, LOCAL, { path: 'a.ts', from, to: await shaOf('a.ts') }, home)
    expect(since?.old).toBe('one\nTWO\nthree\n')
    expect(since?.patch).toContain('+four')
    expect(since?.patch).not.toContain('-two')
  })

  it('leaves nothing in the repository', async () => {
    repo.write('new file [id].ts', 'fresh\n')
    const from = await shaOf('new file [id].ts')
    await keepReviewed(repo.path, LOCAL, { path: 'new file [id].ts', sha: from }, home)
    expect(() => repo.git('cat-file', '-e', from)).toThrow()
    repo.write('new file [id].ts', 'fresh\nmore\n')
    const to = await shaOf('new file [id].ts')
    const since = await diffSinceReviewed(repo.path, LOCAL, { path: 'new file [id].ts', from, to }, home)
    expect(since?.patch).toContain('+more')
  })

  it('compares two committed versions, and still can once git has dropped the reviewed one', async () => {
    repo.git('checkout', '-q', '-b', 'pr')
    repo.write('a.ts', 'one\nTWO\nthree\n')
    repo.commit('first push')
    const range: DiffTarget = { kind: 'range', from: 'main', to: 'pr', mode: 'merge-base' }
    const from = await shaOf('a.ts', range)
    expect(await keepReviewed(repo.path, range, { path: 'a.ts', sha: from }, home)).toBe(true)
    repo.write('a.ts', 'one\nTWO\nthree\nfour\n')
    repo.git('commit', '-q', '-a', '--amend', '-m', 'force push')
    repo.git('reflog', 'expire', '--expire=now', '--all')
    repo.git('gc', '-q', '--prune=now')
    expect(() => repo.git('cat-file', '-e', from)).toThrow()
    const since = await diffSinceReviewed(
      repo.path,
      range,
      { path: 'a.ts', from, to: await shaOf('a.ts', range) },
      home,
    )
    expect(since?.patch).toContain('+four')
    expect(since?.patch).not.toContain('+TWO')
  })

  it('says which version it read when the file changed after it was listed', async () => {
    repo.write('a.ts', 'reviewed\n')
    const from = await shaOf('a.ts')
    await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha: from }, home)
    repo.write('a.ts', 'listed\n')
    const listed = await shaOf('a.ts')
    repo.write('a.ts', 'newer\n')
    const newer = await shaOf('a.ts')
    const since = await diffSinceReviewed(repo.path, LOCAL, { path: 'a.ts', from, to: listed }, home)
    expect(since?.patch).toContain('+newer')
    expect(since?.to).toBe(newer)
  })

  it('lets nobody else read what it keeps, even in a folder made before', async () => {
    const sha = await shaOf('a.ts')
    const keep = async () => {
      repo.write('a.ts', 'private\n')
      await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha }, home)
    }
    await keep()
    const store = join(home, readdirSync(home)[0] ?? '', 'reviewed')
    expect(statSync(store).mode & 0o777).toBe(0o700)
    chmodSync(store, 0o755)
    await keep()
    expect(statSync(store).mode & 0o777).toBe(0o700)
  })

  it('does not keep a file that changed after it was shown, nor a link', async () => {
    repo.write('a.ts', 'shown\n')
    const sha = await shaOf('a.ts')
    repo.write('a.ts', 'changed meanwhile\n')
    expect(await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha }, home)).toBe(false)
    symlinkSync('a.ts', join(repo.path, 'link.ts'))
    expect(await keepReviewed(repo.path, LOCAL, { path: 'link.ts', sha: await shaOf('link.ts') }, home)).toBe(false)
  })

  it('has no diff for a version it never kept or a binary one', async () => {
    repo.write('a.ts', 'shown\n')
    const from = await shaOf('a.ts')
    repo.write('a.ts', 'after\n')
    const to = await shaOf('a.ts')
    expect(await diffSinceReviewed(repo.path, LOCAL, { path: 'a.ts', from, to }, home)).toBeNull()

    repo.write('b.bin', 'a\0b')
    const binary = await shaOf('b.bin')
    await keepReviewed(repo.path, LOCAL, { path: 'b.bin', sha: binary }, home)
    repo.write('b.bin', 'a\0c')
    const next = await shaOf('b.bin')
    expect(await diffSinceReviewed(repo.path, LOCAL, { path: 'b.bin', from: binary, to: next }, home)).toBeNull()

    repo.write('a.ts', 'text\n')
    const text = await shaOf('a.ts')
    await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha: text }, home)
    repo.write('a.ts', 'now\0binary')
    const turned = await shaOf('a.ts')
    expect(await diffSinceReviewed(repo.path, LOCAL, { path: 'a.ts', from: text, to: turned }, home)).toBeNull()
  })

  it('drops the oldest versions past the limit', async () => {
    const shas: string[] = []
    for (const text of ['v1\n', 'v2\n', 'v3\n']) {
      repo.write('a.ts', text)
      const sha = await shaOf('a.ts')
      shas.push(sha)
      await keepReviewed(repo.path, LOCAL, { path: 'a.ts', sha }, home, 2)
      // Told apart by the time they were kept.
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    repo.write('a.ts', 'v4\n')
    const to = await shaOf('a.ts')
    const kept = await Promise.all(
      shas.map((from) => diffSinceReviewed(repo.path, LOCAL, { path: 'a.ts', from, to }, home)),
    )
    expect(kept.map(Boolean)).toEqual([false, true, true])
  })
})
