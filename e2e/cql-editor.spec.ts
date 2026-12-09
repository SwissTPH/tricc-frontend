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

test('typing over a selection of several lines leaves no stray line', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await calculation(page)
  const field = page.getByTestId('field-calculate')
  await field.click()
  await page.keyboard.type('"weight" > 3 and\nTrue\nand false')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('1 = 1')
  await expect(field.locator('.cm-line')).toHaveCount(1)
  await expect(field).toHaveText('1 = 1')
})

test('a problem is shown after the code, on the same row and inside the field', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await calculation(page)
  const field = page.getByTestId('field-calculate')
  await field.click()
  await page.keyboard.type("1 = 1 and\nAnswer('rash")
  const problem = page.getByTestId('field-calculate-problem')
  await expect(problem).toContainText('closing quote')
  // No row of its own: still two lines, the message on the row where the code ends.
  await expect(field.locator('.cm-line')).toHaveCount(2)
  const text = await field.locator('.tricc-cql-src__tok--error').boundingBox()
  const message = await problem.locator('.cm-tricc-problem-text').boundingBox()
  const box = await page.locator('.tricc-cql-src__box').first().boundingBox()
  expect(Math.abs(message!.y + message!.height / 2 - (text!.y + text!.height / 2))).toBeLessThan(4)
  expect(message!.x).toBeGreaterThan(text!.x + text!.width)
  expect(message!.x + message!.width).toBeLessThanOrEqual(box!.x + box!.width)
})

test('a click anywhere in the large window, below the text too, types into the CQL', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await calculation(page)
  const field = page.getByTestId('field-calculate')
  await field.click()
  await page.keyboard.type('1 = 1 and\n2 = 2')
  await page.getByTestId('field-calculate-open-dialog').click()
  await page.getByTestId('field-calculate-dialog-done').focus()
  const box = await page.locator('.tricc-cql-src--fill .tricc-cql-src__box').boundingBox()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height - 30)
  await expect(page.getByTestId('field-calculate-dialog')).toBeFocused()
  await page.keyboard.type(' and 3 = 3')
  await expect(page.getByTestId('field-calculate-dialog').locator('.cm-line').last()).toHaveText(
    '2 = 2 and 3 = 3',
  )
})
