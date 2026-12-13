import { expect, test, type Page } from '@playwright/test'

/**
 * Audit log (feature/20261213-audit-log.md): a change is recorded with a note, shows in the
 * History side by side, and travels with an exported project.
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

test('records a change, shows it in the History and keeps it through export and import', async ({
  page,
}) => {
  await createProject(page, 'Audited guideline')
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('add-integer').click()
  await page.getByTestId('field-name').fill('weight')

  await expect(page.getByTestId('record-change-button')).toBeEnabled()
  await page.getByTestId('record-change-button').click()
  await page.getByTestId('record-change-note').fill('Weight question for the triage')
  await page.getByTestId('record-change-save').click()
  await expect(page.getByTestId('record-change')).toHaveCount(0)
  await expect(page.getByTestId('record-change-button')).toBeDisabled()

  await page.getByTestId('history-button').click()
  const entry = page.getByTestId('history-entry')
  await expect(entry).toHaveCount(1)
  await expect(entry).toContainText('Weight question for the triage')
  await entry.getByRole('button').first().click()
  // The new activity, its start node and the named question, each side by side.
  await expect(entry.getByTestId('history-changes')).toContainText('weight')
  await expect(entry.getByTestId('side-by-side').first()).toBeVisible()
  await page.getByTestId('history-panel').getByRole('button', { name: 'Close' }).click()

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
  await page.getByTestId('history-button').click()
  await expect(page.getByTestId('history-entry')).toContainText('Weight question for the triage')
})

test('the History of a node lists only its own entries', async ({ page }) => {
  await createProject(page, 'Node history')
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('add-integer').click()
  await page.getByTestId('field-name').fill('weight')
  await page.getByTestId('record-change-button').click()
  await page.getByTestId('record-change-save').click()
  await expect(page.getByTestId('record-change-button')).toBeDisabled()

  await page.getByTestId('element-history').click()
  await expect(page.getByTestId('history-panel')).toContainText('History of')
  await expect(page.getByTestId('history-entry')).toHaveCount(1)
})
