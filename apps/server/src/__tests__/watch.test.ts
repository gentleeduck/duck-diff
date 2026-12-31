import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRepo, type TestRepo } from '@duck-diff/testing'
import { classifyPath, watchedFolders, watchRepo } from '../watch'

describe('classifyPath', () => {
  it.each([
    ['src/a.ts', 'worktree'],
    ['.git/index', 'index'],
    ['.git/HEAD', 'refs'],
    ['.git/refs/heads/main', 'refs'],
    ['.git/packed-refs', 'refs'],
    ['.git/config', 'refs'],
    ['.git/objects/ab/cdef', null],
    ['.git/logs/HEAD', null],
    ['.git/index.lock', null],
    ['node_modules/x/index.js', null],
    ['apps/web/node_modules/y', null],
  ])('%s -> %s', (path, expected) => {
    expect(classifyPath(path)).toBe(expected as ReturnType<typeof classifyPath>)
  })
})

describe('watchRepo', () => {
  let repo: TestRepo
  let stop = () => {}
  afterEach(() => {
    stop()
    repo.cleanup()
  })

  // macOS FSEvents can replay writes made just before the watch started, so wait for the reason
  // under test instead of taking the first event.
  function changeOf(expected: string): Promise<string> {
    return new Promise((resolve) => {
      stop = watchRepo(
        repo.path,
        (reason) => {
          if (reason === expected) resolve(reason)
        },
        50,
      )
    })
  }

  it('reports worktree edits once per burst', async () => {
    repo = createRepo()
    repo.write('a.txt', '1\n')
    repo.commit('base')
    const reasons: string[] = []
    const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
    stop = watching
    await watching.ready
    repo.write('a.txt', '2\n')
    repo.write('b.txt', '3\n')
    // macOS delivers events late and may replay the setup writes as a second batch.
    const end = Date.now() + 3000
    while (reasons.length === 0 && Date.now() < end) await Bun.sleep(20)
    await Bun.sleep(200)
    expect(reasons.length).toBeGreaterThanOrEqual(1)
    expect(reasons.length).toBeLessThanOrEqual(2)
    expect(reasons.every((reason) => reason === 'worktree')).toBe(true)
  })

  it('reports index changes from git add', async () => {
    repo = createRepo()
    repo.write('a.txt', '1\n')
    repo.commit('base')
    repo.write('a.txt', '2\n')
    const change = changeOf('index')
    await Bun.sleep(100)
    repo.git('add', 'a.txt')
    expect(await change).toBe('index')
  })

  it('reports ref changes from a commit', async () => {
    repo = createRepo()
    repo.write('a.txt', '1\n')
    repo.commit('base')
    const change = changeOf('refs')
    await Bun.sleep(100)
    repo.git('commit', '-q', '--allow-empty', '-m', 'empty')
    expect(await change).toBe('refs')
  })

  it('reports a remote added from a terminal as a ref change', async () => {
    repo = createRepo()
    repo.write('a.txt', '1\n')
    repo.commit('base')
    const change = changeOf('refs')
    await Bun.sleep(100)
    repo.git('remote', 'add', 'origin', 'https://example.com/r.git')
    expect(await change).toBe('refs')
  })

  it('skips folders git ignores and picks up folders made later', async () => {
    repo = createRepo()
    repo.write('.gitignore', 'node_modules/\n')
    repo.write('node_modules/pkg/index.js', 'x\n')
    repo.write('src/a.ts', '1\n')
    repo.commit('base')
    const reasons: string[] = []
    const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
    stop = watching
    await watching.ready
    repo.write('node_modules/pkg/index.js', 'y\n')
    await Bun.sleep(300)
    expect(reasons).toEqual([])
    repo.write('lib/new.ts', 'n\n')
    await Bun.sleep(300)
    repo.write('lib/new.ts', 'm\n')
    const end = Date.now() + 3000
    while (!reasons.includes('worktree') && Date.now() < end) await Bun.sleep(20)
    expect(reasons).toContain('worktree')
  })

  it('reports edits deep in folders made all at once', async () => {
    repo = createRepo()
    repo.write('.gitignore', 'out/\n')
    repo.commit('base')
    const reasons: string[] = []
    const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
    stop = watching
    await watching.ready
    repo.write('a/b/c/new.ts', '1\n')
    repo.write('a/b/out/made.js', '1\n')
    await Bun.sleep(500)
    reasons.length = 0
    repo.write('a/b/out/made.js', '2\n')
    await Bun.sleep(300)
    expect(reasons).toEqual([])
    repo.write('a/b/c/new.ts', '2\n')
    const end = Date.now() + 3000
    while (!reasons.length && Date.now() < end) await Bun.sleep(20)
    expect(reasons).toContain('worktree')
  })

  it('says nothing once stopped, even halfway through folders just made', async () => {
    repo = createRepo()
    repo.commit('base')
    let stopped = false
    const late: string[] = []
    for (const delay of [1, 3, 6, 10, 15, 25]) {
      stopped = false
      const watching = watchRepo(repo.path, (reason) => stopped && late.push(`${reason} after ${delay} ms`), 5)
      stop = watching
      await watching.ready
      mkdirSync(join(repo.path, `made${delay}/b/c/d/e`), { recursive: true })
      await Bun.sleep(delay)
      watching()
      stopped = true
      await Bun.sleep(150)
    }
    expect(late).toEqual([])
  })

  it('stays out of the .git of a repository made inside this one', async () => {
    repo = createRepo()
    repo.commit('base')
    const reasons: string[] = []
    const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
    stop = watching
    await watching.ready
    mkdirSync(join(repo.path, 'nested'))
    await Bun.sleep(300)
    repo.git('init', '-q', 'nested')
    await Bun.sleep(500)
    reasons.length = 0
    repo.write('nested/.git/objects/info/probe', '1\n')
    await Bun.sleep(300)
    expect(reasons).toEqual([])
  })

  it('does not follow links to folders, nor one that took the place of a folder', async () => {
    repo = createRepo()
    repo.write('src/deep/a.ts', '1\n')
    repo.commit('base')
    const outside = mkdtempSync(join(tmpdir(), 'duck-diff-outside-'))
    try {
      mkdirSync(join(outside, 'out/pkg'), { recursive: true })
      const reasons: string[] = []
      const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
      stop = watching
      await watching.ready
      symlinkSync(outside, join(repo.path, 'link'))
      renameSync(join(repo.path, 'src'), join(outside, 'src'))
      symlinkSync(join(outside, 'src'), join(repo.path, 'src'))
      await Bun.sleep(500)
      reasons.length = 0
      writeFileSync(join(outside, 'out/pkg/made.js'), '1\n')
      writeFileSync(join(outside, 'src/deep/a.ts'), '2\n')
      await Bun.sleep(300)
      expect(reasons).toEqual([])
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('reports edits in a folder that a branch switch took away and brought back', async () => {
    repo = createRepo()
    repo.write('src/deep/a.ts', '1\n')
    repo.commit('base')
    repo.git('switch', '-q', '-c', 'without')
    repo.git('rm', '-q', '-r', 'src')
    repo.commit('no src')
    repo.git('switch', '-q', 'main')
    const reasons: string[] = []
    const watching = watchRepo(repo.path, (reason) => reasons.push(reason), 50)
    stop = watching
    await watching.ready
    for (const gone of [0, 300]) {
      repo.git('switch', '-q', 'without')
      await Bun.sleep(gone)
      repo.git('switch', '-q', 'main')
      await Bun.sleep(500)
      reasons.length = 0
      repo.write('src/deep/a.ts', `${gone}\n`)
      const end = Date.now() + 2000
      while (!reasons.length && Date.now() < end) await Bun.sleep(20)
      expect(reasons, `gone for ${gone} ms`).toContain('worktree')
      repo.git('checkout', '-q', '.')
    }
  })

  it('lists only the folders git can see', async () => {
    repo = createRepo()
    repo.write('.gitignore', 'node_modules/\n')
    repo.write('node_modules/pkg/index.js', 'x\n')
    repo.write('src/deep/a.ts', '1\n')
    repo.write('notes.txt', 'n\n')
    expect((await watchedFolders(repo.path)).sort()).toEqual(['.', 'src', 'src/deep'])
  })
})
