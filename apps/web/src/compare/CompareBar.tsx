import type { DiffTarget } from '@duck-diff/protocol'
import { Button } from '@duck-diff/ui'
import { Files, GitPullRequest, X } from 'lucide-react'
import { useApp } from '../app/AppProvider'
import { COMPARE } from '../app/fit'
import { pullOf } from '../github/pull-review'
import { ReviewChanges } from '../github/ReviewChanges'
import { useRefs } from '../hooks/useRefs'
import { useSession } from '../hooks/useSession'
import { useTarget } from '../hooks/useTarget'
import { useView } from '../hooks/useView'
import type { SessionState } from '../state/session'
import { describeTarget, sideText, withoutPath, withSide } from './model'
import { RefPicker } from './RefPicker'

const selectStats = (state: SessionState) => {
  let additions = 0
  let deletions = 0
  for (const file of state.files) {
    additions += file.additions ?? 0
    deletions += file.deletions ?? 0
  }
  return `${state.files.length}:${additions}:${deletions}`
}

export function CompareBar() {
  const { target, navigate } = useTarget()
  const refs = useRefs()
  const [files = '0', additions = '0', deletions = '0'] = useSession(selectStats).split(':')
  const { from, to, path } = describeTarget(target)
  const text = sideText(target)
  const pull = pullOf(target)
  const { pullSelection } = useApp()
  const { show } = useView()
  // A typed range keeps the one file the diff is narrowed to, as picking either side does.
  const range = (next: DiffTarget) => navigate(path && next.kind === 'range' ? { ...next, path } : next)

  return (
    // Clipped at its edge: whatever cannot fold must not slide under the search box beside it. The names and the
    // path are cut short to make room; the least widths keep them off the counts, which always show whole.
    <div className="@container flex min-w-0 flex-1 items-center gap-2 overflow-hidden py-2 @6xl/top:gap-4">
      <h1 className="flex min-w-24 items-center gap-1 @md:gap-2">
        <RefPicker
          label={from}
          value={text.from}
          side="from"
          refs={refs}
          onPick={(end) => navigate(withSide(target, 'from', end))}
          onRange={range}
        />
        <span className="text-muted-foreground @md:px-1">to</span>
        <RefPicker
          label={to}
          value={text.to}
          side="to"
          refs={refs}
          onPick={(end) => navigate(withSide(target, 'to', end))}
          onRange={range}
        />
      </h1>
      {path ? (
        <span className="flex min-w-14 items-center gap-1 font-mono text-muted-foreground">
          <span className="truncate" title={path}>
            {path}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label="Show every file"
            onClick={() => navigate(withoutPath(target))}>
            <X />
          </Button>
        </span>
      ) : null}
      {pull !== null ? (
        <Button
          size="sm"
          variant="outline"
          aria-label="Conversation"
          title="Conversation"
          className={`shrink-0 ${COMPARE.icon}`}
          onClick={() => {
            pullSelection.set(pull)
            show('prs')
          }}>
          <GitPullRequest />
          <span className={COMPARE.label}>Conversation</span>
        </Button>
      ) : null}
      {pull !== null ? <ReviewChanges fit /> : null}
      <p className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted-foreground tabular-nums">
        <Files aria-hidden className="size-4 @md:hidden" />
        <span className="me-1.5">
          {files} <span className="@max-md:sr-only">{files === '1' ? 'file' : 'files'}</span>
        </span>
        <span className="text-added">+{additions}</span>
        <span className="text-removed">-{deletions}</span>
      </p>
    </div>
  )
}
