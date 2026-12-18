import { expect, test, type Page } from '@playwright/test'

/**
 * Proposed changes (feature/20261213-proposed-changes.md): edits in propose mode stay out of the
 * guideline until a review merges them, as one audited step; the proposal file travels with an
 * exported project.
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const dbs = (await indexedDB.databases?.()) ?? []
    await Promise.all(
      dbs.map(
        (db) =>
          new Promise<void>((resolve) => {
            if (!db.name) return resolve()
            const req = indexedDB.deleteDatabase(db.name)
            req.onsuccess = req.onerror = req.onblocked = () => resolve()
          }),
      ),
    )
    localStorage.clear()
  })
  await page.reload()
})

async function createProject(page: Page, name: string): Promise<void> {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill(name)
  await page.getByTestId('create-project').click()
  await expect(page.getByTestId('save-status')).toBeVisible()
}

const nodes = (page: Page) => page.locator('.react-flow__node')

test('proposes a question, reviews it and merges it into the guideline', async ({ page }) => {
  await createProject(page, 'Proposed guideline')
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await expect(nodes(page)).toHaveCount(1)
  // The activity itself goes to the audit log before the proposal starts.
  await page.getByTestId('record-change-button').click()
  await page.getByTestId('record-change-save').click()
  await expect(page.getByTestId('record-change-button')).toBeDisabled()

  // Proposing, from the mode menu.
  await page.getByTestId('mode-menu').click()
  await page.getByTestId('mode-proposing').click()
  await page.getByTestId('proposal-new').click()
  await page.getByTestId('proposal-tag').fill('weight')
  await page.getByTestId('proposal-title').fill('Ask the weight')
  await page.getByTestId('proposal-summary').fill('Needed for the dose tables')
  await page.getByTestId('proposal-start').click()
  await expect(page.getByTestId('proposal-band')).toContainText('Proposing: Ask the weight')
  await expect(page.getByTestId('mode-menu')).toHaveAttribute('data-mode', 'proposing')

  await page.getByTestId('add-integer').click()
  await page.getByTestId('field-name').fill('weight')
  await expect(nodes(page)).toHaveCount(2)
  // The guideline did not change: nothing to record, and leaving shows it as it was.
  await expect(page.getByTestId('record-change-button')).toBeDisabled()
  await page.getByTestId('proposal-band-leave').click()
  await expect(page.getByTestId('proposal-band')).toHaveCount(0)
  await expect(nodes(page)).toHaveCount(1)

  await page.getByTestId('proposals-button').click()
  const row = page.getByTestId('proposal-row')
  await expect(row).toContainText('Ask the weight')
  await row.getByTestId('proposal-review').click()
  const review = page.getByTestId('proposal-review-panel')
  // No conflict: the review opens on the Proposal tab, the changes are one click away.
  await expect(review.getByTestId('review-tab-proposal')).toHaveAttribute('data-state', 'active')
  await expect(review.getByTestId('review-count-conflicts')).toHaveText('0')
  await review.getByTestId('review-tab-changes').click()
  const item = review.getByTestId('review-item').filter({ hasText: 'weight' }).first()
  await expect(item).toHaveAttribute('data-state', 'take')
  await item.getByRole('button').click()
  await expect(review.getByTestId('review-side-by-side')).toContainText('weight')
  await review.getByTestId('merge-note').fill('Reviewed with the clinical lead')
  await review.getByTestId('proposal-merge').click()
  await expect(review).toHaveCount(0)
  await expect(nodes(page)).toHaveCount(2)

  await page.getByTestId('history-button').click()
  const merged = page.getByTestId('history-entry').filter({ hasText: 'Proposal: Ask the weight' })
  await expect(merged).toContainText('Reviewed with the clinical lead')
  await page.getByTestId('history-panel').getByRole('button', { name: 'Close' }).click()

  // The proposal file goes with the exported project.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  const download = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-archive').click(),
  ]).then(([d]) => d)
  const path = await download.path()
  if (!path) throw new Error('download produced no file')
  await page.goto('/')
  await page.getByTestId('import-archive').setInputFiles(path)
  await expect(page.getByTestId('project-overview')).toBeVisible()
  await page.getByTestId('proposals-button').click()
  await expect(page.getByTestId('proposal-row')).toHaveAttribute('data-status', 'merged')
})

test('a proposal is kept across a reload, and Discard closes it without changes', async ({
  page,
}) => {
  await createProject(page, 'Kept proposal')
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('proposals-button').click()
  await page.getByTestId('proposal-new').click()
  await page.getByTestId('proposal-tag').fill('extra-question')
  await page.getByTestId('proposal-title').fill('Extra question')
  await page.getByTestId('proposal-start').click()
  await page.getByTestId('add-integer').click()
  await page.getByTestId('field-name').fill('age_months')
  await expect(nodes(page)).toHaveCount(2)
  await page.getByTestId('proposal-band-leave').click()
  // The guideline (with the new activity) is saved, and the branch is stored with its edit (its proposal is marked updated) before the reload.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const req = indexedDB.open('tricc-proposals')
            req.onerror = () => resolve(false)
            req.onsuccess = () => {
              const db = req.result
              if (!db.objectStoreNames.contains('proposals')) return resolve(false)
              const all = db.transaction('proposals').objectStore('proposals').getAll()
              all.onsuccess = () =>
                resolve(
                  (all.result as { proposal: { createdAt: string; updatedAt: string } }[]).some(
                    (r) => r.proposal.updatedAt !== r.proposal.createdAt,
                  ),
                )
              all.onerror = () => resolve(false)
            }
          }),
      ),
    )
    .toBe(true)
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })

  await page.reload()
  await page.getByTestId('proposals-button').click()
  await page.getByTestId('proposal-open').click()
  await expect(page.getByTestId('proposal-band')).toContainText('Extra question')
  await expect(nodes(page)).toHaveCount(2)

  await page.getByTestId('proposal-band-review').click()
  await page.getByTestId('proposal-discard').click()
  await expect(page.getByTestId('proposal-band')).toHaveCount(0)
  await expect(nodes(page)).toHaveCount(1)
  await page.getByTestId('proposals-button').click()
  await expect(page.getByTestId('proposal-row')).toHaveAttribute('data-status', 'discarded')
})
