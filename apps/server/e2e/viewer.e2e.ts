import { expect, test } from './fixture'

test('lists the changed files and shows the diff', async ({ page, app }) => {
  await page.goto(app.url)
  await expect(page.getByRole('banner')).toContainText('2 files')
  const tree = page.getByRole('tree', { name: 'Changed files' })
  await expect(tree.getByRole('treeitem', { name: /app\.ts/ })).toBeVisible()
  await expect(tree.getByRole('treeitem', { name: /notes\.txt/ })).toBeVisible()
  await expect(page.locator('main')).toContainText('export const answer = 42')
})

test('switching to staged shows only staged changes', async ({ page, app, repo }) => {
  repo.git('add', 'README.md')
  await page.goto(app.url)
  await page.getByRole('button', { name: /Compare to working tree/ }).click()
  await page.getByRole('option', { name: 'Staged' }).click()
  await expect(page.getByRole('banner')).toContainText('HEAD')
  await expect(page.getByRole('banner')).toContainText('staged')
  await expect(page.getByRole('banner')).toContainText('0 files')
})

test('a commit picked on either side compares as it is, with the working tree or with HEAD', async ({
  page,
  app,
  repo,
}) => {
  repo.commit('second')
  repo.write('README.md', '# demo\nmore\n')
  await page.goto(app.url)
  const banner = page.getByRole('banner')
  await expect(banner).toContainText('1 file')

  // The base commit against the working tree: what second committed and the edit since.
  await page.getByRole('button', { name: /Compare from HEAD/ }).click()
  await page.getByRole('option', { name: /base/ }).click()
  await expect(banner).toContainText('working tree')
  await expect(banner).toContainText('3 files')

  // HEAD against its own parent, which three dots would have shown as nothing.
  await page.getByRole('button', { name: /Compare from/ }).click()
  await page.getByRole('option', { name: 'HEAD', exact: true }).click()
  await expect(page.getByRole('option')).toHaveCount(0)
  await page.getByRole('button', { name: /Compare to working tree/ }).click()
  await page.getByRole('option', { name: /base/ }).click()
  await expect(banner).toContainText('2 files')
})

test('any revision can be typed in the picker, such as one commit and its parent', async ({ page, app, repo }) => {
  const second = repo.commit('second')
  await page.goto(app.url)
  const banner = page.getByRole('banner')
  await page.getByRole('button', { name: /Compare from HEAD/ }).click()
  await page.getByPlaceholder(/Branch, tag/).fill(`${second}^`)
  // git names the commit that was typed before it is picked.
  await expect(page.locator('[data-ref-check]')).toContainText('base')
  await page.keyboard.press('Enter')
  await expect(banner).toContainText(`${second.slice(0, 7)}^`)
  await expect(page.getByPlaceholder(/Branch, tag/)).toHaveCount(0)

  await page.getByRole('button', { name: /Compare to working tree/ }).click()
  await page.getByPlaceholder(/Branch, tag/).fill(second)
  await expect(page.getByRole('option', { name: /second/ }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  // Exactly what the second commit changed: the edited file and the new one.
  await expect(banner).toContainText('2 files')
  await expect(banner).not.toContainText('working tree')
})

test('a caret before a hash, a bad hash and a whole range are all read the way git reads them', async ({
  page,
  app,
  repo,
}) => {
  const second = repo.commit('second')
  const short = second.slice(0, 9)
  await page.goto(app.url)
  const banner = page.getByRole('banner')
  const input = page.getByPlaceholder(/Branch, tag/)

  // ^abc is the commit before abc, said as much before it is picked.
  await page.getByRole('button', { name: /Compare from HEAD/ }).click()
  await input.fill(`^${short}`)
  await expect(page.locator('[data-ref-check]')).toContainText(`before ${second.slice(0, 7)}`)
  await expect(page.locator('[data-ref-check]')).toContainText('base')
  await page.keyboard.press('Enter')
  await expect(banner).toContainText(`${short}^`)
  await expect(input).toHaveCount(0)

  // A hash that is not here is said to be so, and Enter leaves the comparison alone.
  await page.getByRole('button', { name: /Compare from/ }).click()
  await input.fill('1eb597840')
  await expect(page.getByRole('alert').filter({ hasText: 'no commit starts with 1eb597840 here' })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(banner).toContainText(`${short}^`)
  await expect(input).toHaveCount(0)

  // A range sets both sides at once.
  await page.getByRole('button', { name: /Compare to working tree/ }).click()
  await input.fill(`${short}^..${short}`)
  await page.keyboard.press('Enter')
  await expect(banner).toContainText('2 files')
  await expect(banner).not.toContainText('working tree')
})

test('a side opens with its ref to edit in place, as in an address bar', async ({ page, app, repo }) => {
  repo.commit('second')
  await page.goto(app.url)
  const banner = page.getByRole('banner')
  await page.getByRole('button', { name: /Compare from HEAD/ }).click()
  const input = page.getByPlaceholder(/Branch, tag/)
  await expect(input).toHaveValue('HEAD')
  await page.keyboard.press('End')
  await page.keyboard.type('^')
  await page.keyboard.press('Enter')
  await expect(banner).toContainText('HEAD^')
  await expect(input).toHaveCount(0)

  // Typing straight away replaces the whole value.
  await page.getByRole('button', { name: /Compare from HEAD\^/ }).click()
  await expect(input).toHaveValue('HEAD^')
  await page.keyboard.type('HEAD')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Compare from HEAD', exact: true })).toBeVisible()
})

test('edits on disk appear without reloading', async ({ page, app, repo }) => {
  await page.goto(app.url)
  await expect(page.getByRole('banner')).toContainText('2 files')
  await expect(page.getByRole('contentinfo')).toContainText('Live')
  repo.write('README.md', '# demo\nmore\n')
  await expect(page.getByRole('banner')).toContainText('3 files')
})

test('t switches between split and stacked', async ({ page, app }) => {
  await page.goto(app.url)
  await expect(page.locator('main')).toContainText('export const answer = 42')
  await expect(page.locator('[data-layout="split"]')).toBeAttached()
  await page.keyboard.press('t')
  await expect(page.locator('[data-layout="unified"]')).toBeAttached()
})

test('the palette jumps to a file', async ({ page, app }) => {
  await page.goto(app.url)
  await expect(page.locator('main')).toContainText('export const answer = 42')
  await page.keyboard.press('Control+p')
  await page.getByRole('dialog').getByRole('combobox').fill('notes')
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toContainText('fresh file')
})

test('a file header and its gaps all act: unchanged lines open above and below, the file folds, Viewed folds it', async ({
  page,
  app,
  repo,
}) => {
  const lines = Array.from({ length: 80 }, (_, i) => `export const line${i} = ${i}`)
  repo.write('long.ts', `${lines.join('\n')}\n`)
  repo.commit('long')
  lines[40] = 'export const line40 = 4000'
  repo.write('long.ts', `${lines.join('\n')}\n`)
  await page.goto(app.url)
  const main = page.locator('main')
  await expect(main).toContainText('line40 = 4000')

  // The lines above the change, then the lines after it.
  const above = page.getByRole('button', { name: 'Show 37 unchanged lines' })
  await above.click()
  await expect(main).toContainText('line10 = 10')
  await expect(above).toHaveCount(0)
  // Rows are drawn near the screen only, so the lower gap comes into the page once scrolled to.
  await page.locator('[data-diff-view]').evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const below = page.getByRole('button', { name: /Show 3\d unchanged lines/ })
  await below.click()
  await expect(below).toHaveCount(0)
  await page.locator('[data-diff-view]').evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect(main).toContainText('line79 = 79')

  // Folding hides the file's body; opening brings it back.
  await page.getByRole('button', { name: 'Hide long.ts' }).click()
  await expect(main).not.toContainText('line5 = 5')
  // Reopened, it starts from its first lines; how far down the screen reaches does not matter.
  await page.getByRole('button', { name: 'Show long.ts' }).click()
  await expect(main).toContainText('line5 = 5')

  // Viewed folds it too, and unticking opens it again.
  const viewed = page.getByRole('checkbox', { name: 'Viewed' }).first()
  await page.getByRole('button', { name: 'Hide long.ts' }).waitFor()
  await page.locator('[data-diff-view]').getByText('long.ts', { exact: true }).first().hover()
  await viewed.click()
  await expect(page.getByRole('button', { name: 'Show long.ts' })).toBeVisible()
})

test('a viewed file that changes again opens and counts as not viewed', async ({ page, app, repo }) => {
  await page.goto(app.url)
  const main = page.getByRole('main')
  await expect(main).toContainText('answer = 42')
  await page.locator('[data-diff-view]').getByText('src/app.ts', { exact: true }).first().hover()
  await page.getByRole('checkbox', { name: 'Viewed' }).first().click()
  await expect(page.getByRole('button', { name: 'Show src/app.ts' })).toBeVisible()

  repo.write('src/app.ts', 'export const answer = 43\nexport const name = "duck"\n')
  await expect(main).toContainText('answer = 43')
  await expect(page.getByRole('button', { name: 'Hide src/app.ts' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Viewed' }).first()).toHaveAttribute('aria-checked', 'false')
})

const numbered = (change: Record<number, string>) =>
  `${Array.from({ length: 60 }, (_, i) => change[i] ?? `export const line${i} = ${i}`).join('\n')}\n`

test('a file edited after it was viewed shows only what is new, and its full diff on request', async ({
  page,
  app,
  repo,
}) => {
  repo.write('long.ts', numbered({}))
  repo.commit('long')
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"' }))
  await page.goto(app.url)
  const main = page.getByRole('main')
  const header = page.getByRole('button', { name: /^(Hide|Show) long\.ts$/ }).locator('..')
  await expect(main).toContainText('line5 = "reviewed"')
  const kept = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  expect((await kept).status()).toBe(204)
  await expect(page.getByText('Changed since review')).toHaveCount(0)

  const edited = { 5: 'export const line5 = "reviewed"', 40: 'export const line40 = "new"' }
  repo.write('long.ts', numbered(edited))
  await expect(main).toContainText('line40 = "new"')
  await expect(main).not.toContainText('line5 = "reviewed"')
  await expect(header).toContainText('Changed since review')
  await expect(header).toContainText('+1 -1')
  await expect(page.getByRole('treeitem', { name: /long\.ts/ })).toHaveAttribute('title', /Changed since review/)
  await expect(page.getByRole('button', { name: /viewed/ }).filter({ hasText: '1 changed since' })).toBeVisible()

  await header.getByRole('button', { name: 'Show the full diff' }).click()
  await expect(main).toContainText('line5 = "reviewed"')
  await expect(main).toContainText('line40 = "new"')
  await expect(header).toContainText('+2 -2')
  // The choice outlives a reload, and the way back is there too.
  await page.reload()
  await expect(main).toContainText('line5 = "reviewed"')
  await header.getByRole('button', { name: 'Show only what changed since your review' }).click()
  await expect(main).not.toContainText('line5 = "reviewed"')

  // Viewed again, the next edit is compared with this version.
  const keptAgain = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  await keptAgain
  await expect(page.getByRole('button', { name: 'Show long.ts' })).toBeVisible()
  repo.write('long.ts', numbered({ ...edited, 20: 'export const line20 = "newer"' }))
  await expect(main).toContainText('line20 = "newer"')
  await expect(main).not.toContainText('line40 = "new"')
})

test('a commit pushed to a branch after its review shows alone', async ({ page, app, repo }) => {
  repo.git('checkout', '-q', '--', '.')
  repo.write('long.ts', numbered({}))
  repo.commit('long')
  repo.git('switch', '-q', '-c', 'feature')
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"' }))
  repo.commit('first')
  const target = { kind: 'range', from: 'main', to: 'feature', mode: 'merge-base' }
  await page.goto(`${app.url}&target=${encodeURIComponent(JSON.stringify(target))}`)
  const main = page.getByRole('main')
  const header = page.getByRole('button', { name: /^(Hide|Show) long\.ts$/ }).locator('..')
  const kept = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  await kept
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"', 40: 'export const line40 = "new"' }))
  repo.commit('second')
  await expect(main).toContainText('line40 = "new"')
  await expect(main).not.toContainText('line5 = "reviewed"')
  await expect(header).toContainText('Changed since review')
})

test('what changed since a review opens its gaps on the file as it is now', async ({ page, app, repo }) => {
  repo.write('long.ts', numbered({}))
  repo.commit('long')
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"' }))
  await page.goto(app.url)
  const main = page.getByRole('main')
  await page.getByRole('button', { name: 'Diff settings' }).click()
  await page.getByRole('switch', { name: 'Show unchanged lines' }).click()
  await page.keyboard.press('Escape')
  await expect(main).toContainText('line30 = 30')
  const header = page.getByRole('button', { name: /^(Hide|Show) long\.ts$/ }).locator('..')
  const kept = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  await kept

  // Two lines more at the top move every line under them.
  repo.write('long.ts', `// one\n// two\n${numbered({ 5: 'export const line5 = "reviewed"' })}`)
  await expect(header).toContainText('Changed since review')
  const line = main.locator('[data-line="13"][data-side="additions"]').first()
  await expect(line).toContainText('line10 = 10')
})

test('a comment the new changes leave out is opened in the full diff', async ({ page, app, repo }) => {
  repo.write('long.ts', numbered({}))
  repo.commit('long')
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"' }))
  await page.goto(app.url)
  const main = page.getByRole('main')
  const header = page.getByRole('button', { name: /^(Hide|Show) long\.ts$/ }).locator('..')
  const button = page.getByRole('button', { name: 'Comment on line' })
  await expect(async () => {
    await page.mouse.move(0, 0)
    await main.getByText('export const line5 = "reviewed"').last().hover()
    await button.click({ timeout: 1000 })
  }).toPass()
  await page.getByRole('textbox', { name: 'New comment' }).fill('Why a string?')
  await page.getByRole('button', { name: 'Save comment' }).click()
  await expect(page.getByRole('textbox', { name: 'New comment' })).toBeHidden()
  const kept = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  await kept

  const edited = { 5: 'export const line5 = "reviewed"', 40: 'export const line40 = "new"' }
  repo.write('long.ts', numbered(edited))
  await expect(main).toContainText('line40 = "new"')
  await expect(main.getByText('Why a string?')).toHaveCount(0)
  await page.getByRole('button', { name: /^Comments/ }).click()
  await page.getByRole('dialog').getByText('Why a string?').click()
  await expect(main.getByText('Why a string?')).toBeVisible()
  await expect(header.getByRole('button', { name: 'Show only what changed since your review' })).toBeVisible()
})

test('a change is never staged from the view of what is new since a review', async ({ page, app, repo }) => {
  repo.write('long.ts', numbered({}))
  repo.commit('long')
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"' }))
  await page.goto(`${app.url}&target=${encodeURIComponent('{"kind":"unstaged"}')}`)
  const main = page.getByRole('main')
  const header = page.getByRole('button', { name: /^(Hide|Show) long\.ts$/ }).locator('..')
  const kept = page.waitForResponse((response) => response.url().endsWith('/api/reviewed'))
  await header.getByRole('checkbox', { name: 'Viewed' }).click()
  await kept
  repo.write('long.ts', numbered({ 5: 'export const line5 = "reviewed"', 40: 'export const line40 = "new"' }))
  await expect(main).toContainText('line40 = "new"')

  await main.getByText('export const line40 = "new"').last().hover()
  await expect(page.getByRole('button', { name: 'Comment on line' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stage change' })).toHaveCount(0)
  await main.focus()
  await page.keyboard.press('s')
  await expect(page.getByText('This file shows only what changed since your review')).toBeVisible()
  expect(repo.git('diff', '--cached', '--name-only')).toBe('')

  await page.keyboard.press('Shift+V')
  await expect(main).toContainText('line5 = "reviewed"')
  await page.keyboard.press('s')
  await expect.poll(() => repo.git('diff', '--cached')).toContain('line5 = "reviewed"')
  expect(repo.git('diff', '--cached')).not.toContain('line40 = "new"')
})

test('Show unchanged lines opens every gap in the diff', async ({ page, app, repo }) => {
  const lines = Array.from({ length: 80 }, (_, i) => `export const line${i} = ${i}`)
  repo.write('long.ts', `${lines.join('\n')}\n`)
  repo.commit('long')
  lines[40] = 'export const line40 = 4000'
  repo.write('long.ts', `${lines.join('\n')}\n`)
  await page.goto(app.url)
  const main = page.locator('main')
  await expect(main).toContainText('line40 = 4000')
  await expect(page.getByRole('button', { name: /Show \d+ unchanged lines/ }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Diff settings' }).click()
  await page.getByRole('switch', { name: 'Show unchanged lines' }).click()
  await page.keyboard.press('Escape')
  await expect(main).toContainText('line10 = 10')
  await expect(page.getByRole('button', { name: /Show \d+ unchanged lines/ })).toHaveCount(0)
})

test('counts the files viewed and goes to the next one not viewed', async ({ page, app }) => {
  await page.goto(app.url)
  const progress = page.getByRole('button', { name: /viewed/ }).filter({ hasText: '/ 2 viewed' })
  await expect(progress).toContainText('0 / 2 viewed')
  const notes = page.locator('[data-diff-view] [data-row="header"]').filter({ hasText: 'notes.txt' }).first()
  await notes.hover()
  await notes.getByRole('checkbox', { name: 'Viewed' }).click()
  await expect(progress).toContainText('1 / 2 viewed')
  await progress.click()
  await expect(
    page.getByRole('tree', { name: 'Changed files' }).getByRole('treeitem', { name: /app\.ts/ }),
  ).toHaveAttribute('aria-selected', 'true')
})

test('folding or viewing a long file read halfway brings the next file up after it', async ({ page, app, repo }) => {
  const long = Array.from({ length: 300 }, (_, i) => `export const a${i} = ${i}`)
  repo.write('a/long.ts', `${long.join('\n')}\n`)
  repo.commit('long')
  repo.write('a/long.ts', `${long.map((line) => `${line} // changed`).join('\n')}\n`)
  repo.write('z/next.ts', 'export const next = 1\n')
  // A long file after it, so the page stays taller than where the reader was once the first one folds.
  repo.write('zz/after.ts', `${Array.from({ length: 400 }, (_, i) => `export const z${i} = ${i}`).join('\n')}\n`)
  await page.goto(app.url)
  const scroller = page.locator('[data-diff-view]')
  const nextHeader = page.locator('[data-diff-view]').getByRole('button', { name: 'Hide z/next.ts' })
  const readHalfway = async () => {
    await scroller.evaluate((element) => {
      element.scrollTop = 2500
    })
    await expect(nextHeader).toHaveCount(0)
    // The pinned header takes over once the page has drawn the new place.
    await expect(page.getByRole('button', { name: 'Hide a/long.ts' })).toHaveCount(1)
  }

  await readHalfway()
  await page.getByRole('button', { name: 'Hide a/long.ts' }).first().click()
  await expect(nextHeader).toBeVisible()
  expect(await scroller.evaluate((element) => element.scrollTop)).toBeLessThan(200)

  await page.getByRole('button', { name: 'Show a/long.ts' }).first().click()
  await readHalfway()
  await page.getByRole('checkbox', { name: 'Viewed' }).first().click()
  await expect(nextHeader).toBeVisible()
  expect(await scroller.evaluate((element) => element.scrollTop)).toBeLessThan(200)
})

test('blame shows who changed each line of the new side, from the header', async ({ page, app }) => {
  await page.goto(app.url)
  const main = page.locator('main')
  await expect(main).toContainText('export const answer = 42')
  await page.locator('[data-diff-view]').getByText('src/app.ts', { exact: true }).first().hover()
  await page.getByRole('button', { name: 'Blame: who changed each line' }).first().click()
  // Both sides: the removed line at HEAD, by the base commit, the edited one not committed yet.
  await expect(page.locator('[data-diff-view]').getByText('Duck Test').first()).toBeVisible()
  await expect(page.locator('[data-diff-view]').getByText('Uncommitted').first()).toBeVisible()
  await page.getByRole('button', { name: 'Hide blame' }).first().click()
  await expect(page.locator('[data-diff-view]').getByText('Duck Test')).toHaveCount(0)
})

test('settings live on the server, so a browser with nothing saved still has them', async ({ page, app, browser }) => {
  await page.goto(app.url)
  await expect(page.locator('[data-layout="split"]')).toBeAttached()
  await page.keyboard.press('t')
  await expect(page.locator('[data-layout="unified"]')).toBeAttached()
  // Saves go out in batches; leaving the page sends what is left.
  await page.close({ runBeforeUnload: true })
  const fresh = await (await browser.newContext()).newPage()
  await fresh.goto(app.url)
  await expect(fresh.locator('main')).toContainText('export const answer = 42')
  await expect(fresh.locator('[data-layout="unified"]')).toBeAttached()
  expect(await fresh.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('duck-diff:')))).toEqual(
    [],
  )
})

test('a comparison with a ref the repo does not have says which, not that nothing changed', async ({ page, app }) => {
  const target = { kind: 'range', from: 'nope', to: 'HEAD', mode: 'merge-base' }
  await page.goto(`${app.url}&target=${encodeURIComponent(JSON.stringify(target))}`)
  const message = 'nope is not a branch, tag or commit in this repo'
  await expect(page.getByRole('navigation', { name: 'Changed files' }).getByText(message)).toBeVisible()
  await expect(page.getByText('No changes in this comparison')).toHaveCount(0)
})

test('a diff sent from Neovim leaves the graph for Changes', async ({ page, app }) => {
  await page.goto(`${app.url}&view=graph`)
  await expect(page.getByRole('region', { name: 'Worktrees' })).toBeVisible()
  const url = new URL(app.url)
  const send = async () => {
    const response = await page.request.post(`${url.origin}/api/navigate`, {
      headers: { 'x-duck-diff-token': url.searchParams.get('token') ?? '' },
      data: { target: { kind: 'staged' } },
    })
    return ((await response.json()) as { pages: number }).pages
  }
  // The page counts once its live connection is up.
  await expect.poll(send).toBeGreaterThan(0)
  await expect(page.getByRole('navigation', { name: 'Changed files' })).toBeVisible()
  await expect(page).toHaveURL(/\/changes/)
})
