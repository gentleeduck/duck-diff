import { chmod, lstat, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { hashWorkTreeFiles } from './files'
import { duckHome } from './home'
import { PATCH_FLAGS } from './patch'
import { runGit, runGitBytes } from './run'
import { type DiffTarget, readsWorkTree } from './target'
import { repoId } from './undo'

const KEEP = 2000
const MAX_BYTES = 4 * 1024 * 1024

// What a reviewed file held is often in no commit, so it is kept as a git object in a folder of our own: git can
// diff against it, the repo gains nothing, and git's own cleanup cannot drop it.
const storeFor = (repo: string, home: string) => join(home, repoId(repo), 'reviewed')
const reading = (store: string) => ({ GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(store) })

async function prune(store: string, keep: number): Promise<void> {
  const names = await readdir(store, { recursive: true })
  const objects = names.filter((name) => /^[0-9a-f]{2}[\\/][0-9a-f]{38,}$/.test(name)).map((name) => join(store, name))
  if (objects.length <= keep) return
  const aged = await Promise.all(
    objects.map(async (path) => ({
      path,
      at: await stat(path).then(
        (info) => info.mtimeMs,
        () => 0,
      ),
    })),
  )
  aged.sort((a, b) => a.at - b.at)
  await Promise.all(aged.slice(0, aged.length - keep).map(({ path }) => rm(path, { force: true })))
}

// False when there is nothing to keep: the file changed after it was shown, is a link, or is too big to diff here.
export async function keepReviewed(
  repo: string,
  target: DiffTarget,
  file: { path: string; sha: string },
  home = duckHome(),
  keep = KEEP,
): Promise<boolean> {
  const store = storeFor(repo, home)
  await mkdir(store, { recursive: true })
  // Git writes its objects readable by all, and the file kept may not have been.
  await chmod(store, 0o700)
  const env = { GIT_OBJECT_DIRECTORY: store }
  let kept: string
  if (readsWorkTree(target)) {
    const info = await lstat(join(repo, file.path)).catch(() => null)
    if (!info?.isFile() || info.size > MAX_BYTES) return false
    kept = await runGit(['hash-object', '-w', '--', file.path], { cwd: repo, env })
  } else {
    if (Number(await runGit(['cat-file', '-s', file.sha], { cwd: repo })) > MAX_BYTES) return false
    const input = await runGitBytes(['cat-file', 'blob', file.sha], { cwd: repo })
    kept = await runGit(['hash-object', '-w', '--stdin'], { cwd: repo, env, input })
  }
  await prune(store, keep)
  return kept.trim() === file.sha
}

export interface SinceReviewed {
  patch: string
  // The whole file as it was reviewed, the old side of the patch.
  old: string
  // The version the patch goes up to: a working file may have changed since the one asked for.
  to: string
}

// What changed in a file after it was reviewed; null when that version is gone or is not text.
export async function diffSinceReviewed(
  repo: string,
  target: DiffTarget,
  file: { path: string; from: string; to: string },
  home = duckHome(),
): Promise<SinceReviewed | null> {
  const options = { cwd: repo, env: reading(storeFor(repo, home)) }
  const type = await runGit(['cat-file', '-t', file.from], { ...options, okExitCodes: [128] })
  if (type.trim() !== 'blob') return null
  const old = await runGitBytes(['cat-file', 'blob', file.from], options)
  if (old.length > MAX_BYTES || old.subarray(0, 8000).includes(0)) return null
  const worktree = readsWorkTree(target)
  const version = async () => (worktree ? (await hashWorkTreeFiles(repo, [file.path])).get(file.path) : file.to)
  const to = await version()
  const sides = worktree ? [file.from, '--', `:(literal)${file.path}`] : [file.from, file.to]
  const patch = await runGit(['diff', ...PATCH_FLAGS, ...sides], options)
  // No hunk: the file turned binary. Written to meanwhile, there is no telling which version git read.
  if (!to || !patch.includes('\n@@ ') || (await version()) !== to) return null
  return { patch, old: old.toString('utf8'), to }
}
