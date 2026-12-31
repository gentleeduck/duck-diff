import { type FSWatcher, statSync, watch } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runGit } from '@duck-diff/git'
import type { ChangeReason } from '@duck-diff/protocol'

// Comment changes come from the api, never from the file system.
type RepoChange = Exclude<ChangeReason, 'reviews'>

const RANK: Record<RepoChange, number> = { saved: 0, worktree: 1, index: 2, refs: 3 }

export function classifyPath(relative: string): RepoChange | null {
  const path = relative.replaceAll('\\', '/')
  if (path.split('/').includes('node_modules')) return null
  if (!path.startsWith('.git/') && path !== '.git') return 'worktree'
  if (path.endsWith('.lock')) return null
  if (path === '.git/index') return 'index'
  // Remotes and the branches' upstreams live in .git/config.
  if (path === '.git/HEAD' || path === '.git/packed-refs' || path === '.git/config' || path.startsWith('.git/refs/'))
    return 'refs'
  return null
}

export type RepoWatch = (() => void) & { ready: Promise<void> }

// Folders git tracks or would list as untracked, plus every folder above them; ignored trees such as
// node_modules are never walked, which keeps start-up fast in large repos.
export async function watchedFolders(repo: string): Promise<string[]> {
  const out = await runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo })
  const folders = new Set<string>(['.'])
  for (const path of out.split('\0')) {
    let at = path.lastIndexOf('/')
    while (at > 0) {
      const folder = path.slice(0, at)
      if (folders.has(folder)) break
      folders.add(folder)
      at = folder.lastIndexOf('/')
    }
  }
  return [...folders]
}

async function isIgnored(repo: string, folder: string): Promise<boolean> {
  const out = await runGit(['check-ignore', '--', folder], { cwd: repo, okExitCodes: [1] }).catch(() => '')
  return out.trim() !== ''
}

// Tells a folder from another made later in its place, which its watcher knows nothing of.
const identity = (info: { ino: number; birthtimeMs: number }) => `${info.ino}:${info.birthtimeMs}`

export function watchRepo(repo: string, onChange: (reason: RepoChange) => void, debounceMs = 150): RepoWatch {
  let pending: RepoChange | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  const watchers = new Map<string, { watcher: FSWatcher; id: string }>()

  const report = (relative: string) => {
    const reason = classifyPath(relative)
    if (!reason || closed) return
    if (!pending || RANK[reason] > RANK[pending]) pending = reason
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      const fired = pending
      pending = null
      timer = null
      if (fired) onChange(fired)
    }, debounceMs)
  }

  const drop = (folder: string) => {
    for (const [path, { watcher }] of watchers) {
      if (path !== folder && !path.startsWith(`${folder}/`)) continue
      watcher.close()
      watchers.delete(path)
    }
  }

  const add = (folder: string, recursive = false) => {
    if (closed || watchers.has(folder)) return
    try {
      const id = identity(statSync(join(repo, folder)))
      const watcher = watch(join(repo, folder), { recursive }, (event, filename) => {
        if (!filename) return
        const relative = folder === '.' ? filename.toString() : `${folder}/${filename}`
        report(relative)
        // A folder created after start-up gets its own watcher unless git ignores it.
        if (event === 'rename') void follow(relative)
      })
      watcher.on('error', () => {
        watcher.close()
        if (watchers.get(folder)?.watcher === watcher) watchers.delete(folder)
      })
      watchers.set(folder, { watcher, id })
    } catch {
      // The folder went away between listing and watching; nothing to watch.
    }
  }

  const follow = async (relative: string) => {
    // This repository's .git has watchers of its own, and one inside it is another's business.
    if (closed || relative.split(/[\\/]/).includes('.git')) return
    // A link is not followed: git records where it points and never looks past it.
    const info = await lstat(join(repo, relative)).catch(() => null)
    const known = watchers.get(relative)
    if (known && (!info || known.id !== identity(info))) drop(relative)
    if (!info?.isDirectory() || watchers.has(relative) || (await isIgnored(repo, relative))) return
    if (closed) return
    add(relative)
    // Folders made inside it before that watcher (mkdir -p, a checkout) were announced to no one.
    const inside = await readdir(join(repo, relative), { withFileTypes: true }).catch(() => [])
    // Another repository's folders are its own; git answers nothing here about what it ignores.
    if (!inside.some((entry) => entry.name === '.git'))
      for (const entry of inside) if (entry.isDirectory()) await follow(`${relative}/${entry.name}`)
    // Neither were files written since the change that led here was reported.
    report(relative)
  }

  add('.git')
  add('.git/refs', true)
  const ready = watchedFolders(repo).then(
    (folders) => {
      for (const folder of folders) add(folder)
    },
    () => add('.'),
  )

  return Object.assign(
    () => {
      closed = true
      if (timer) clearTimeout(timer)
      for (const { watcher } of watchers.values()) watcher.close()
      watchers.clear()
    },
    { ready },
  )
}
