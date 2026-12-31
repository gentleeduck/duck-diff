// A file's new side in full, at the version it was read.
export interface FullText {
  sha: string | null
  lines: readonly string[]
}

// The last two versions read: the changes on screen can still be those of the one before.
export const addText = (texts: readonly FullText[] = [], next: FullText): FullText[] =>
  [next, ...texts.filter(({ sha }) => sha !== next.sha)].slice(0, 2)

// The text for a diff that goes up to shown. A version just listed keeps the text before it until its own is read,
// where closing every open gap for that moment would make the page jump.
export function textFor(
  texts: readonly FullText[] | undefined,
  shown: string | null,
  listed: string | null,
): FullText | undefined {
  return texts?.find(({ sha }) => sha === shown) ?? (shown === listed ? texts?.[0] : undefined)
}
