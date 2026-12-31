import { afterEach, describe, expect, it } from 'bun:test'
import { listFiles } from '@duck-diff/git'
import type { DiffTarget } from '@duck-diff/protocol'
import { type Fixture, startFixture } from './helpers'

let fixture: Fixture
afterEach(async () => fixture.close())

const target: DiffTarget = { kind: 'local' }
const shaOf = async (path: string) =>
  (await listFiles(fixture.repo.path, target)).find((file) => file.path === path)?.newSha ?? ''
const post = (path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${fixture.server.port}${path}`, {
    method: 'POST',
    headers: { 'x-duck-diff-token': fixture.server.token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const start = async () => {
  fixture = await startFixture((repo) => {
    repo.write('a.txt', 'one\n')
    repo.commit('base')
    repo.write('a.txt', 'one\ntwo\n')
  })
}

describe('/api/reviewed', () => {
  it('answers what changed since each file was reviewed, and null where that is not known', async () => {
    await start()
    const from = await shaOf('a.txt')
    expect((await post('/api/reviewed', { target, path: 'a.txt', sha: from })).status).toBe(204)
    fixture.repo.write('a.txt', 'one\ntwo\nthree\n')
    const to = await shaOf('a.txt')
    const unknown = { path: 'a.txt', from: 'f'.repeat(40), to }
    const response = await post('/api/reviewed/since', { target, files: [{ path: 'a.txt', from, to }, unknown] })
    const [since, none] = (await response.json()) as ({ patch: string; old: string; to: string } | null)[]
    expect(since?.old).toBe('one\ntwo\n')
    expect(since?.to).toBe(to)
    expect(since?.patch).toContain('+three')
    expect(since?.patch).not.toContain('+two')
    expect(none).toBeNull()
  })

  it('refuses paths outside the repo and anything that is not an object id', async () => {
    await start()
    const sha = await shaOf('a.txt')
    expect((await post('/api/reviewed', { target, path: '../a.txt', sha })).status).toBe(400)
    expect((await post('/api/reviewed', { target, path: 'a.txt', sha: '--stdin' })).status).toBe(400)
    const files = [{ path: 'a.txt', from: 'HEAD:a.txt', to: sha }]
    expect((await post('/api/reviewed/since', { target, files })).status).toBe(400)
  })
})
