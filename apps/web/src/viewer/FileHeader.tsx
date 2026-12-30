import type { ChangedFile, FileStatus } from '@duck-diff/protocol'
import { Badge, type BadgeTone, Button } from '@duck-diff/ui'
import { ChevronRight, FileClock, FileDiff, GitMerge } from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../app/AppProvider'
import { useView } from '../hooks/useView'
import { openMerge } from '../merge/open-merge'
import { fileNote } from './file-info'

const ADDED = 'soft-success'
const CHANGED = 'soft-warning'
const REMOVED = 'soft-destructive'
const MOVED = 'soft-done'

function ResolveButton({ path }: { path: string }) {
  const app = useApp()
  const { show } = useView()
  return (
    <Button size="sm" variant="outline" aria-label={`Resolve ${path}`} onClick={() => openMerge(app, show, path)}>
      <GitMerge />
      Resolve
    </Button>
  )
}

// Soft fills in the status color, so the badge reads at a glance without shouting over the code.
const STATUS: Record<FileStatus, { label: string; tone: BadgeTone }> = {
  added: { label: 'Added', tone: ADDED },
  untracked: { label: 'New', tone: ADDED },
  copied: { label: 'Copied', tone: ADDED },
  modified: { label: 'Modified', tone: CHANGED },
  'type-changed': { label: 'Type changed', tone: CHANGED },
  conflicted: { label: 'Conflict', tone: REMOVED },
  deleted: { label: 'Deleted', tone: REMOVED },
  renamed: { label: 'Renamed', tone: MOVED },
}

// A file that changed after it was viewed, and the way between only what is new and its full diff.
interface Review {
  // The new changes' line counts while the file shows only those; null while it shows the full diff.
  since: { additions: number; deletions: number } | null
  // Absent when the version viewed was not kept, so there is only the full diff.
  toggle?: (() => void) | undefined
}

// Replaces the diff library's own header so every file starts with duck-ui controls.
export function FileHeader({
  path,
  file,
  collapsed,
  onToggle,
  onOpen,
  review,
  children,
}: {
  path: string
  file: ChangedFile | undefined
  collapsed: boolean
  onToggle(): void
  // Opens the file in the Files view; absent where the checkout does not hold this version.
  onOpen?(): void
  review?: Review | undefined
  children: ReactNode
}) {
  const note = file ? fileNote(file) : null
  const counts = review?.since ?? file
  return (
    <div className="@container/file flex h-11 items-center gap-3 border-border border-b bg-card px-3 font-sans">
      <Button
        variant="ghost"
        size="icon"
        aria-label={collapsed ? `Show ${path}` : `Hide ${path}`}
        aria-expanded={!collapsed}
        onClick={onToggle}>
        <ChevronRight className={`size-4 transition-transform ${collapsed ? '' : 'rotate-90'}`} />
      </Button>
      {file ? (
        <Badge variant={STATUS[file.status].tone} size="sm">
          {STATUS[file.status].label}
        </Badge>
      ) : null}
      {review ? (
        <Badge
          variant="soft-info"
          size="sm"
          className="shrink-0"
          title={
            review.toggle
              ? 'Changed after you marked it viewed'
              : 'Changed after you marked it viewed. The version you viewed was not kept, so this is the full diff.'
          }>
          <FileClock aria-hidden className="size-3.5 @4xl/file:hidden" />
          <span className="@max-4xl/file:sr-only">Changed since review</span>
        </Badge>
      ) : null}
      {file?.status === 'conflicted' ? <ResolveButton path={file.path} /> : null}
      {/* Each part cuts itself short: a path too long for the rest of the row would otherwise vanish whole. */}
      <span className="flex min-w-0 items-center gap-1" title={onOpen ? `Open ${path} in Files` : path}>
        {file?.oldPath ? (
          <span className="min-w-0 shrink-[4] truncate text-muted-foreground">{file.oldPath} to</span>
        ) : null}
        {onOpen ? (
          <Button
            variant="nothing"
            size="none"
            type="button"
            onClick={onOpen}
            className="block min-w-0 shrink truncate rounded-none text-start hover:text-tn-blue hover:underline">
            {path}
          </Button>
        ) : (
          <span className="min-w-0 truncate">{path}</span>
        )}
      </span>
      {/* A file with no line changed leaves out +0 -0; its note says why. */}
      {counts && counts.additions !== null && counts.deletions !== null && counts.additions + counts.deletions > 0 ? (
        <span className={`shrink-0 tabular-nums ${review ? '@max-2xl/file:hidden' : ''}`}>
          <span className="text-added">+{counts.additions}</span>{' '}
          <span className="text-removed">-{counts.deletions}</span>
        </span>
      ) : null}
      {/* Short of room, the note gives way first (its full text on hover), then the path; the buttons never do. */}
      {note ? (
        <span title={note} className="ms-auto min-w-0 shrink-[1000] truncate text-muted-foreground">
          {note}
        </span>
      ) : null}
      <span className={`flex shrink-0 items-center gap-1 ${note ? '' : 'ms-auto'}`}>
        {review?.toggle ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={review.since ? 'Show the full diff' : 'Show only what changed since your review'}
            title={review.since ? 'Show the full diff' : 'Show only what changed since your review'}
            className="@max-2xl/file:size-7 @max-2xl/file:px-0!"
            onClick={review.toggle}>
            {review.since ? <FileDiff /> : <FileClock />}
            <span className="@max-2xl/file:hidden">{review.since ? 'Full diff' : 'Only new'}</span>
          </Button>
        ) : null}
        {children}
      </span>
    </div>
  )
}
