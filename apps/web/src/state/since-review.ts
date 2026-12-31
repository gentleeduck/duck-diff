import { type ChangedFile, type DiffTarget, type SinceReviewed, targetKey } from '@duck-diff/protocol'
import type { CodeViewDiffItem } from '@pierre/diffs'
import type { Api } from '../lib/api'
import { itemId, toDiffItem } from '../lib/items'
import { createStore, type Store } from '../lib/store'
import { lineText, type Side } from '../review/anchor'
import { ownFiles, type Session, shouldCollapse } from './session'
import { reviewedBefore, type Viewed } from './viewed'

export interface SinceDiff {
  item: CodeViewDiffItem<undefined>
  // The whole file as it was reviewed, the old side of this diff.
  old: string
  // The version it goes up to; the page may already list a newer one, or not list this one yet.
  to: string
  additions: number
  deletions: number
}

export interface Since {
  // The content the file was viewed at.
  from: string
  // Null when that version was not kept or is not text: only the full diff can be shown.
  diff: SinceDiff | 'reading' | null
}

export interface SinceState {
  files: ReadonlyMap<string, Since>
  // Files switched to their full diff, with the content they were viewed at, so viewing one again starts over.
  full: ReadonlySet<string>
}

// Files that changed after they were viewed, each with a diff of only what is new.
export interface SinceReview extends Store<SinceState> {
  at(path: string): Since | null
  // The file at the version whose changes are on screen, which is the one a viewed mark is for.
  onScreen(file: ChangedFile): ChangedFile
  // Between only the new changes and the full diff.
  toggle(path: string): void
  // Goes to the full diff when the new changes leave this line out.
  showLine(path: string, side: Side, line: number): void
}

interface Missing {
  file: ChangedFile
  from: string
  to: string
  key: string
}

// Diffs kept for files no longer on the page, so going back to a tab shows them at once.
const KEPT = 300

const versionKey = (path: string, sha: string) => `${path}@${sha}`
const diffKey = (path: string, from: string, to: string) => `${path}:${from}:${to}`
// Per comparison: that a working file could not be read says nothing about the same version in a commit.
const readKey = (target: DiffTarget, path: string, from: string, to: string) =>
  `${targetKey(target)}:${diffKey(path, from, to)}`

// The new changes the page shows for a file, or null where it shows the full diff.
export function shownSince({ files, full }: SinceState, path: string): SinceDiff | null {
  const since = files.get(path)
  if (!since?.diff || since.diff === 'reading' || full.has(versionKey(path, since.from))) return null
  return since.diff
}

// The diff's items as the page shows them.
export function withSince(state: SinceState, items: CodeViewDiffItem<undefined>[]): CodeViewDiffItem<undefined>[] {
  return state.files.size ? items.map((item) => shownSince(state, item.fileDiff.name)?.item ?? item) : items
}

function readDiff(file: ChangedFile, from: string, since: SinceReviewed[number]): SinceDiff | null {
  const item = since && toDiffItem(since.patch)
  if (!since || !item) return null
  // Git names two blobs by their ids; the page knows the file by its path.
  const { path } = file
  Object.assign(item.fileDiff, { name: path, prevName: undefined, type: 'change' })
  item.fileDiff.cacheKey = diffKey(path, from, since.to)
  item.id = itemId(path)
  const { hunks } = item.fileDiff
  const additions = hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0)
  const deletions = hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0)
  item.collapsed = shouldCollapse({ ...file, additions, deletions }, since.patch)
  return { item, old: since.old, to: since.to, additions, deletions }
}

export function createSinceReview(api: Api, session: Session, viewed: Viewed): SinceReview {
  const store = createStore<SinceState>({ files: new Map(), full: new Set() })
  const cache = new Map<string, SinceDiff | null>()
  const asked = new Set<string>()
  let wanted = new Map<string, { from: string; key: string }>()

  // Viewed versions on their way to the server, which cannot compare with one before it has it.
  const keeping = new Map<string, Promise<void>>()
  viewed.onMark((target, { path, newSha, binary, submodule }) => {
    if (!newSha) return
    const key = versionKey(path, newSha)
    // A new review starts on its new changes, whatever an earlier one of this same content was switched to.
    if (store.get().full.has(key))
      store.set((prev) => ({ ...prev, full: new Set([...prev.full].filter((entry) => entry !== key)) }))
    if (binary || submodule) return
    const keep = api
      .keepReviewed(target, path, newSha)
      .catch(() => {})
      .finally(() => keeping.delete(key))
    keeping.set(key, keep)
  })

  let comparison = ''
  let published = ''
  // Newer: diffs that went past the version asked for, by the key they were asked under.
  const publish = (newer: ReadonlyMap<string, SinceDiff> = new Map()) => {
    const same = published === comparison
    published = comparison
    if (!wanted.size && !store.get().files.size) return
    store.set((prev) => {
      const files = new Map<string, Since>()
      for (const [path, { from, key }] of wanted) {
        const before = prev.files.get(path)
        // A file that changed once more shows what it had until the new diff is here.
        const held = same && before?.from === from ? before.diff : 'reading'
        const read = newer.get(key) ?? cache.get(key)
        files.set(path, { from, diff: read === undefined ? held : read })
      }
      return { ...prev, files }
    })
  }

  const read = async (target: DiffTarget, missing: Missing[]) => {
    for (const { key } of missing) asked.add(key)
    await Promise.all(missing.map(({ file, from }) => keeping.get(versionKey(file.path, from))))
    const request = missing.map(({ file, from, to }) => ({ path: file.path, from, to }))
    const answers = await api.sinceReviewed(target, request).catch(() => null)
    const newer = new Map<string, SinceDiff>()
    missing.forEach(({ file, from, to, key }, i) => {
      asked.delete(key)
      const diff = readDiff(file, from, answers?.[i] ?? null)
      // Edited again before git read it: shown now, but kept only as the version it is.
      if (diff && diff.to !== to) newer.set(key, diff)
      cache.set(readKey(target, file.path, from, diff?.to ?? to), diff)
    })
    publish(newer)
    // A read that failed is tried again when something changes next.
    if (!answers) for (const { key } of missing) cache.delete(key)
  }

  let last: unknown[] = []
  const update = () => {
    const { target } = session.get()
    const files = ownFiles(session.get())
    const now = [viewed.get(), target, files]
    if (now.every((value, i) => value === last[i])) return
    last = now
    comparison = targetKey(target)
    const changed = files ? reviewedBefore(viewed.get(), target, files) : new Map<string, string>()
    const missing: Missing[] = []
    wanted = new Map()
    for (const file of files ?? []) {
      const from = changed.get(file.path)
      if (!from) continue
      const key = readKey(target, file.path, from, file.newSha ?? '')
      wanted.set(file.path, { from, key })
      if (file.binary || file.submodule || !file.newSha) cache.set(key, null)
      else if (!cache.has(key) && !asked.has(key)) missing.push({ file, from, to: file.newSha, key })
    }
    if (cache.size > KEPT) {
      const keys = new Set([...wanted.values()].map(({ key }) => key))
      for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key)
    }
    publish()
    if (missing.length) void read(target, missing)
  }
  session.subscribe(update)
  viewed.subscribe(update)

  const toggle = (path: string) => {
    const since = store.get().files.get(path)
    if (!since?.diff || since.diff === 'reading') return
    const key = versionKey(path, since.from)
    store.set((prev) => {
      const full = new Set(prev.full)
      if (!full.delete(key)) full.add(key)
      return { ...prev, full }
    })
  }
  return {
    ...store,
    at: (path) => store.get().files.get(path) ?? null,
    onScreen(file) {
      const to = shownSince(store.get(), file.path)?.to
      return to && to !== file.newSha ? { ...file, newSha: to } : file
    },
    toggle,
    showLine(path, side, line) {
      const diff = shownSince(store.get(), path)
      if (diff && (side === 'deletions' || lineText(diff.item.fileDiff, side, line) === null)) toggle(path)
    },
  }
}
