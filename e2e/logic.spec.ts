import { expect, test, type Page } from '@playwright/test'

/**
 * The Logic tab (feature/20261201-calculate-functions.md): a function is made on its page,
 * called from a calculation, and the call opens it again.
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

async function placeNode(page: Page, type: string): Promise<void> {
  const button = page.getByTestId(`add-${type}`)
  if ((await button.count()) === 0) await page.getByTestId('tab-nodes').click()
  await button.click()
}

test('a function is made on the Logic tab and called from a calculation', async ({ page }) => {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill('Functions')
  await page.getByTestId('create-project').click()

  await page.getByTestId('tab-logic').click()
  await page.getByTestId('nav-logic-functions').click()
  await expect(page.getByTestId('no-functions')).toBeVisible()
  await page.getByTestId('function-add').click()
  await page.getByTestId('function-code').fill('Twice')
  await page.getByTestId('function-label').fill('twice')
  await page.getByTestId('function-param-add').click()
  await page.getByTestId('function-param-0-name').fill('x')
  await page.getByTestId('function-body').pressSequentially('x * 2')
  await page.getByTestId('function-save').click()
  await expect(page.getByTestId('function-view')).toContainText('Function Twice')
  await expect(page.getByTestId('nav-logic-functions-count')).toHaveText('1')

  await page.getByTestId('tab-activities').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await placeNode(page, 'calculate')
  const field = page.getByTestId('field-calculate')
  await field.pressSequentially('Twi')
  await page.getByTestId('field-calculate-complete-fn-Twice').click()
  await expect(field).toHaveText('Twice(x)')
  await field.fill('Twice(1, 2)')
  await expect(page.getByTestId('field-calculate-problem')).toHaveAttribute(
    'title',
    /takes up to 1 value/,
  )
  await field.fill('Twice(3)')
  await expect(page.getByTestId('field-calculate-problem')).toHaveCount(0)
  await page.getByTestId('field-calculate-done').click()

  const call = page.getByTestId('field-calculate-display').locator('[data-function="Twice"]')
  await expect(call).toHaveText('twice')
  await page.getByTestId('field-calculate-display').getByLabel('About the call to Twice').click()
  await expect(page.getByTestId('field-calculate-call-row-x')).toContainText('given — 3')
  await page.getByTestId('field-calculate-display').getByText('Open function').click()
  await expect(page.getByTestId('function-view')).toContainText('Function Twice')
  await expect(page.getByTestId('function-called')).toBeVisible()
})

test('the Logic tab lists Tables, Functions and Retrievals, each opening its list', async ({
  page,
}) => {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill('Logic lists')
  await page.getByTestId('create-project').click()

  // The decision tables are no longer a tab of their own.
  await expect(page.getByTestId('tab-tables')).toHaveCount(0)
  await page.getByTestId('tab-logic').click()
  await expect(page.getByTestId('logic-list').getByRole('button')).toHaveText([
    /^Tables\s*0$/,
    /^Functions\s*0$/,
    /^Retrievals\s*0$/,
  ])

  for (const [list, empty, add] of [
    ['tables', 'no-tables', 'table-add'],
    ['functions', 'no-functions', 'function-add'],
    ['retrievals', 'no-retrievals', 'retrieval-add'],
  ] as const) {
    await page.getByTestId(`nav-logic-${list}`).click()
    await expect(page.getByTestId(`nav-logic-${list}`)).toHaveAttribute('aria-current', 'true')
    await expect(page.getByTestId(empty)).toBeVisible()
    await expect(page.getByTestId(add)).toBeVisible()
  }

  await page.getByTestId('nav-logic-tables').click()
  await page.getByTestId('table-add').click()
  await expect(page.getByTestId('table-editor')).toBeVisible()
  await expect(page.getByTestId('nav-logic-tables-count')).toHaveText('1')
  await expect(page.getByTestId('tab-logic-count')).toHaveText('1')
  await page.getByTestId('crumb-logic-tables').click()
  await expect(page.getByTestId('table-row-table')).toBeVisible()
  await page.getByTestId('table-row-table').press('Enter')
  await expect(page.getByTestId('table-editor')).toBeVisible()
})
