import type { ChangedFile, GitHubReviewComment, PendingComment, ReviewComment } from '@duck-diff/protocol'
import type { CodeViewDiffItem, DiffLineAnnotation, FileDiffMetadata } from '@pierre/diffs'
import { isImage } from '../viewer/file-info'
import { anchorComments, type Side } from './anchor'

export interface Draft {
  path: string
  side: Side
  line: number
  // Set when the comment covers several lines, ending at line.
  startLine?: number
  // Set when the comment is on selected words rather than whole lines.
  startCol?: number
  endCol?: number
  lineHash: string
  // The lines as they read now, for a suggested change to start from.
  text?: string
}

export type Note =
  | { kind: 'comment'; comment: ReviewComment; outdated: boolean }
  | { kind: 'draft'; draft: Draft }
  | { kind: 'image'; file: ChangedFile }
  | { kind: 'github'; thread: GitHubReviewComment[] }
  | { kind: 'pending'; comment: PendingComment; index: number }

export type NoteItem = CodeViewDiffItem<Note>

// Which note this is among those on one line, to key it in a list.
export function noteKey(note: Note): string {
  if (note.kind === 'comment') return `comment:${note.comment.id}`
  if (note.kind === 'github') return `github:${note.thread[0]?.id}`
  if (note.kind === 'pending') return `pending:${note.index}`
  if (note.kind === 'image') return `image:${note.file.path}`
  return 'draft'
}

interface Cached {
  base: CodeViewDiffItem<undefined>
  key: string
  out: NoteItem
}

// CodeView only re-renders an item whose version changed, so every new object gets a fresh version
// and an unchanged file keeps its old object to skip the update entirely. Folded paths (viewed files) collapse.
export function createAnnotator() {
  const cache = new Map<string, Cached>()
  let version = 0

  return (
    items: readonly CodeViewDiffItem<undefined>[],
    comments: readonly ReviewComment[],
    draft: Draft | null,
    folded: ReadonlySet<string> = new Set(),
    files: readonly ChangedFile[] = [],
    opened: ReadonlySet<string> = new Set(),
    remote: readonly GitHubReviewComment[] = [],
    pending: readonly PendingComment[] = [],
    // The full diff of each file whose item shows only what changed since its review. Notes are placed by both, and
    // only those on the new side, whose line numbers they share.
    full: ReadonlyMap<string, FileDiffMetadata> = new Map(),
  ): NoteItem[] => {
    const threads = githubThreads(remote)
    const images = new Map(files.filter((file) => file.binary && isImage(file.path)).map((file) => [file.path, file]))
    const byPath = new Map<string, ReviewComment[]>()
    for (const comment of comments) byPath.set(comment.path, [...(byPath.get(comment.path) ?? []), comment])

    const live = new Set(items.map((item) => item.id))
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id)

    return items.map((item) => {
      const path = item.fileDiff.name
      const whole = full.get(path)
      const shows = (old: boolean) => !whole || !old
      const own = (byPath.get(path) ?? []).filter((comment) => shows(comment.side === 'deletions'))
      const annotations: DiffLineAnnotation<Note>[] = anchorComments(own, item.fileDiff, ...(whole ? [whole] : [])).map(
        ({ comment, line, outdated }) => ({
          side: comment.side,
          lineNumber: line,
          metadata: { kind: 'comment', comment, outdated },
        }),
      )
      for (const thread of threads.get(path) ?? []) {
        const [first] = thread
        if (first?.line && shows(first.side === 'LEFT')) {
          annotations.push({
            side: first.side === 'LEFT' ? 'deletions' : 'additions',
            lineNumber: first.line,
            metadata: { kind: 'github', thread },
          })
        }
      }
      for (const [index, comment] of pending.entries()) {
        if (comment.path !== path || !shows(comment.side === 'LEFT')) continue
        annotations.push({
          side: comment.side === 'LEFT' ? 'deletions' : 'additions',
          lineNumber: comment.line,
          metadata: { kind: 'pending', comment, index },
        })
      }
      const image = images.get(path)
      // Binary images have no lines, so their preview sits above the (empty) diff as a file-level note.
      if (image) annotations.unshift({ side: 'additions', lineNumber: 0, metadata: { kind: 'image', file: image } })
      if (draft?.path === path && shows(draft.side === 'deletions')) {
        annotations.push({ side: draft.side, lineNumber: draft.line, metadata: { kind: 'draft', draft } })
      }
      // An explicit open beats both the viewed mark and the size rule that folds big files.
      const collapsed = !opened.has(path) && (folded.has(path) || Boolean(item.collapsed))
      const key = JSON.stringify([collapsed, annotations])
      const cached = cache.get(item.id)
      if (cached && cached.base === item && cached.key === key) return cached.out
      const out: NoteItem = { ...(item as NoteItem), annotations, collapsed, version: ++version }
      cache.set(item.id, { base: item, key, out })
      return out
    })
  }
}

// Replies point at the first comment of their thread; outdated threads (no line) stay on GitHub.
function githubThreads(comments: readonly GitHubReviewComment[]): Map<string, GitHubReviewComment[][]> {
  const roots = new Map<number, GitHubReviewComment[]>()
  for (const comment of comments) {
    if (comment.inReplyTo === null) roots.set(comment.id, [comment])
  }
  for (const comment of comments) {
    if (comment.inReplyTo !== null) roots.get(comment.inReplyTo)?.push(comment)
  }
  const byPath = new Map<string, GitHubReviewComment[][]>()
  for (const thread of roots.values()) {
    const path = thread[0]?.path ?? ''
    byPath.set(path, [...(byPath.get(path) ?? []), thread])
  }
  return byPath
}
