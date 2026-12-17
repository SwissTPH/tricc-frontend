import { expect, test, type Page } from '@playwright/test'

/**
 * Choosing the outputs of a project (feature/20261217-output-strategies.md, phase 1): Export to
 * lists the outputs shipped with the editor, ticking two activates their statements, and the
 * choice survives a save and a reload. The options form (app id, interventions) is phase 2.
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

async function saved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
}

test('ticks OpenSRP and CHT, and the choice survives a reload', async ({ page }) => {
  await createProject(page, 'Outputs guideline')
  await page.getByTestId('tab-outputs').click()

  const opensrp = page.getByTestId('output-tick-OpenSRPStrategy')
  const cht = page.getByTestId('output-tick-XLSFormCHTStrategy')
  await expect(opensrp).not.toBeChecked()
  await expect(cht).not.toBeChecked()
  await expect(page.getByTestId('output-tick-XLSFormCHTHFStrategy')).toBeVisible()

  await opensrp.check()
  await cht.check()
  await expect(page.getByTestId('tab-outputs')).toContainText('2')
  // the ticked outputs' statements are now loaded in the project
  await expect(page.getByTestId('capability-remove-@tricc/capabilities-opensrp')).toBeVisible()
  await expect(page.getByTestId('capability-remove-@tricc/capabilities-xlsform-cht')).toBeVisible()
  await saved(page)

  await page.reload()
  await page.getByTestId('tab-outputs').click()
  await expect(page.getByTestId('output-tick-OpenSRPStrategy')).toBeChecked()
  await expect(page.getByTestId('output-tick-XLSFormCHTStrategy')).toBeChecked()
  await expect(page.getByTestId('output-tick-FHIRStrategy')).not.toBeChecked()

  await page.getByTestId('output-tick-OpenSRPStrategy').uncheck()
  await saved(page)
  await page.reload()
  await page.getByTestId('tab-outputs').click()
  await expect(page.getByTestId('output-tick-OpenSRPStrategy')).not.toBeChecked()
  await expect(page.getByTestId('output-tick-XLSFormCHTStrategy')).toBeChecked()
})
