import { expect, test, type Page } from '@playwright/test'

/**
 * CQL editor with a readable view (feature/20261128-cql-editor-and-readable-view.md): one side
 * in the right panel, both sides in the large window, and Show all on a long expression.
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

async function calculation(page: Page): Promise<void> {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill('Readable')
  await page.getByTestId('create-project').click()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  const button = page.getByTestId('add-calculate')
  if ((await button.count()) === 0) await page.getByTestId('tab-nodes').click()
  await button.click()
}

test('one side in the panel, both in the large window', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await calculation(page)

  const editor = page.getByTestId('field-calculate-editor')
  await expect(editor).toHaveAttribute('data-layout', 'single')
  await page.getByTestId('field-calculate').fill('AgeInMonths() < 60 and Today() > 1')
  await page.getByTestId('field-calculate-pane-readable').click()
  await expect(page.getByTestId('field-calculate-display')).toContainText('age in months < 60')
  await expect(page.getByTestId('field-calculate')).toHaveCount(0)

  await page.getByTestId('field-calculate-open-dialog').click()
  const dialog = page.getByTestId('field-calculate-dialog-editor')
  await expect(dialog).toHaveAttribute('data-layout', 'dual')
  await expect(page.getByTestId('field-calculate-dialog')).toBeVisible()
  await expect(page.getByTestId('field-calculate-dialog-display')).toContainText('and today')
  await page.getByTestId('field-calculate-dialog-done').click()

  await page.getByTestId('field-calculate-done').click()
  await expect(page.getByTestId('field-calculate-display')).toBeVisible()
})

test('a long expression is folded to three lines with Show all', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await calculation(page)
  const long = [1, 2, 3, 4, 5, 6, 7].map((n) => `${n} = ${n}`).join(' and ')
  await page.getByTestId('field-calculate').fill(long)
  await page.getByTestId('field-calculate-done').click()
  await expect(page.getByTestId('field-calculate-display')).toHaveClass(/--folded/)
  await page.getByTestId('field-calculate-show-all').click()
  await expect(page.getByTestId('field-calculate-dialog-editor')).toHaveAttribute(
    'data-folded',
    'source',
  )
  await expect(page.getByTestId('field-calculate-dialog-display')).toContainText('7 is 7')
})
