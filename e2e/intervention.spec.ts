import { expect, test, type Page } from '@playwright/test'

/**
 * An intervention runs segments: a process, then the activity (or dispatch) that runs it. The
 * condition lives on the intervention, not on each row.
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

/** Open the intervention editor, if it is not open. */
async function openEditor(page: Page, iv = 'intervention'): Promise<void> {
  if ((await page.getByTestId(`intervention-settings-${iv}`).count()) === 0) {
    await page.getByTestId(`configure-intervention-${iv}`).click()
  }
}

/** Show a tab of the open intervention editor (General, Starts, Segments, Settings, Scope). */
async function openTab(
  page: Page,
  tab: 'general' | 'starts' | 'segments' | 'settings' | 'scope',
  iv = 'intervention',
): Promise<void> {
  await page.getByTestId(`iv-tab-${tab}-${iv}`).click()
}

/**
 * Add a row to the intervention's Segments table: a draft row, its process, then the activity,
 * which saves the row at its place in the run order.
 */
async function addSegment(
  page: Page,
  activityId: string,
  { iv = 'intervention', process = 'triage' } = {},
): Promise<void> {
  await openEditor(page, iv)
  await openTab(page, 'segments', iv)
  await page.getByTestId(`add-process-to-${iv}`).click()
  await page.getByTestId(`segment-process-${iv}-new`).selectOption(process)
  await page.getByTestId(`segment-activity-${iv}-new`).selectOption(activityId)
  await expect(page.getByTestId(`segment-row-${iv}-new`)).toHaveCount(0)
}

async function closeEditor(page: Page, iv = 'intervention'): Promise<void> {
  await page.getByTestId(`intervention-settings-${iv}-close`).click()
  await expect(page.getByTestId(`intervention-settings-${iv}`)).toHaveCount(0)
}

/** Add an activity from the navigator; its id comes from the name. */
async function addActivity(page: Page, name: string): Promise<void> {
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('new-activity-name').fill(name)
  await page.getByTestId('create-activity').click()
  await expect(page.getByTestId('activity-canvas')).toBeVisible()
  await page.getByTestId('nav-overview').click()
}

/** A project holding one activity, `triage`, which an intervention can run as a segment. */
async function projectWithActivity(page: Page, name: string): Promise<void> {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill(name)
  await page.getByTestId('create-project').click()
  await addActivity(page, 'Triage')
}

test('builds an intervention from scratch and it survives a reload', async ({ page }) => {
  await projectWithActivity(page, 'Intervention guideline')

  await page.getByTestId('add-intervention').click()
  await page.getByTestId('configure-intervention-intervention').click()

  await page.getByTestId('iv-title-intervention').fill('Sick child consultation')
  await page.getByTestId('iv-name-intervention').fill('sick-child')
  await openTab(page, 'starts')
  await page.getByTestId('iv-intent-intervention').fill('Children under five')
  await page.getByTestId('iv-cql-intervention').fill('AgeInMonths() < 60')
  await expect(page.getByTestId('intervention-settings-intervention-save')).toBeVisible()
  await expect(page.getByTestId('intervention-settings-intervention-close')).toBeVisible()
  await page.getByTestId('intervention-settings-intervention-save').click()
  await expect(page.getByTestId('intervention-settings-intervention')).toHaveCount(0)
  await addSegment(page, 'triage')

  await expect(page.getByTestId('segment-number-intervention-0')).toHaveText('100')
  await closeEditor(page)
  await expect(page.getByTestId('intervention-intervention')).toContainText(
    'Sick child consultation',
  )
  await expect(page.getByTestId('segment-entry-intervention-0')).toContainText('triage')

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()

  await expect(page.getByTestId('segment-entry-intervention-0')).toContainText('triage')
  await expect(page.getByTestId('intervention-intervention-applicability')).toContainText(
    'Children under five',
  )
})

// fix/20261226-segment-row-incomplete.md
test('a segment row is saved only once it runs an activity', async ({ page }) => {
  await projectWithActivity(page, 'Draft segment guideline')
  await page.getByTestId('add-intervention').click()
  await openEditor(page)
  await openTab(page, 'segments')

  // Added and left without an activity: closing the dialog saves no row.
  await page.getByTestId('add-process-to-intervention').click()
  await expect(page.getByTestId('segment-row-intervention-new')).toHaveAttribute(
    'data-draft',
    'true',
  )
  await page.getByTestId('segment-process-intervention-new').selectOption('registration')
  await closeEditor(page)
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await expect(page.getByTestId('intervention-intervention')).toBeVisible()
  await expect(page.getByTestId('segment-entry-intervention-0')).toHaveCount(0)
  await openEditor(page)
  await openTab(page, 'segments')
  await expect(page.locator('[data-testid^="segment-row-intervention-"]')).toHaveCount(0)

  // Added and given an activity: saved.
  await page.getByTestId('add-process-to-intervention').click()
  await page.getByTestId('segment-activity-intervention-new').selectOption('triage')
  await expect(page.getByTestId('segment-row-intervention-0')).toBeVisible()
  await expect(page.getByTestId('segment-row-intervention-0')).not.toHaveAttribute(
    'aria-invalid',
    'true',
  )
  await closeEditor(page)
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await expect(page.getByTestId('segment-entry-intervention-0')).toContainText('Triage')
})

test('an activity in an intervention is no longer unassigned', async ({ page }) => {
  await projectWithActivity(page, 'Assignment guideline')
  await expect(page.getByTestId('unassigned-triage')).toBeVisible()

  await page.getByTestId('add-intervention').click()
  await addSegment(page, 'triage')
  await closeEditor(page)

  await expect(page.getByTestId('unassigned-triage')).toHaveCount(0)
})

test('the condition stays on the intervention, not on the activity reference', async ({ page }) => {
  await projectWithActivity(page, 'Conditional guideline')
  await page.getByTestId('add-intervention').click()
  await addSegment(page, 'triage')

  await openTab(page, 'starts')
  await page.getByTestId('iv-cql-intervention').fill('AgeInMonths() < 60')

  await expect(page.getByTestId('iv-cql-intervention')).toHaveText('AgeInMonths() < 60')
  await expect(page.getByTestId('segment-row-intervention-0')).not.toContainText('conditional')
  await expect(page.locator('[data-testid^="iv-activity-cql-"]')).toHaveCount(0)
})

test('a reserved trigger mode is selectable but blocks export', async ({ page }) => {
  await projectWithActivity(page, 'Trigger guideline')
  await page.getByTestId('add-intervention').click()
  await page.getByTestId('configure-intervention-intervention').click()

  await openTab(page, 'starts')
  await page.getByTestId('iv-trigger-intervention').selectOption('planned')
  await closeEditor(page)
  await page.getByTestId('tab-validation').click()

  const issue = page.getByTestId('issue-intervention.reserved-trigger')
  await expect(issue).toBeVisible()
  await expect(issue).toContainText('planning layer')
})

test('read-only disables intervention editing entirely', async ({ page }) => {
  await projectWithActivity(page, 'Read only intervention')
  await page.getByTestId('add-intervention').click()

  await page.getByTestId('mode-menu').click()
  await page.getByTestId('mode-viewing').click()
  await page.getByTestId('configure-intervention-intervention').click()

  await expect(page.getByTestId('iv-title-intervention')).toBeDisabled()
  await expect(page.getByTestId('intervention-settings-intervention-save')).toHaveCount(0)
  await page.getByTestId('intervention-settings-intervention-close').click()
  await expect(page.getByTestId('intervention-settings-intervention')).toHaveCount(0)
  await expect(page.getByTestId('add-process-to-intervention')).toHaveCount(0)
  await expect(page.getByTestId('delete-intervention-intervention')).toHaveCount(0)
})

test('deleting an intervention asks first', async ({ page }) => {
  await projectWithActivity(page, 'Delete intervention')
  await page.getByTestId('add-intervention').click()
  await page.getByTestId('configure-intervention-intervention').click()

  await page.getByTestId('delete-intervention-intervention').click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await expect(page.getByTestId('intervention-intervention')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByTestId('intervention-settings-intervention')).toBeVisible()

  await page.getByTestId('delete-intervention-intervention').click()
  await page.getByTestId('delete-intervention-intervention-cancel').click()
  await expect(page.getByTestId('intervention-intervention')).toBeVisible()

  await page.getByTestId('delete-intervention-intervention').click()
  await page.getByTestId('delete-intervention-intervention-confirm').click()
  await expect(page.getByTestId('intervention-intervention')).toHaveCount(0)
  await expect(page.getByTestId('no-interventions')).toBeVisible()
})

test('activities are one list, and a process label marks where an activity can start', async ({
  page,
}) => {
  await projectWithActivity(page, 'Labels guideline')
  await addActivity(page, 'Weight')

  // Label triage with its process: a chip of its own kind, listed first.
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('library-card-triage').click()
  await page.getByTestId('configure-activity').click()
  await page.getByTestId('act-labels').fill('triage,')
  await page.getByTestId('activity-settings-save').click()

  await page.getByTestId('tab-activities').click()
  await expect(page.getByTestId('library-card-triage')).toBeVisible()
  await expect(page.getByTestId('library-card-weight')).toBeVisible()
  await expect(page.getByTestId('library-label-triage-triage')).toHaveAttribute(
    'data-kind',
    'process',
  )
  await page.getByTestId('library-search-activity').fill('triage')
  await expect(page.getByTestId('library-card-weight')).toHaveCount(0)

  // The Segments table offers the labelled activity first.
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('add-intervention').click()
  await openEditor(page)
  await openTab(page, 'segments')
  await page.getByTestId('add-process-to-intervention').click()
  await page.getByTestId('segment-process-intervention-new').selectOption('triage')
  await expect(
    page.getByTestId('segment-activity-intervention-new-matching').locator('option'),
  ).toHaveText(['Triage (triage)'])
})

test('overview and activities use the full browser width', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  await projectWithActivity(page, 'Column width')

  const root = await page.locator('#root').boundingBox()
  if (!root) throw new Error('app column missing')
  expect(root.x).toBeLessThanOrEqual(1)
  expect(root.width).toBeGreaterThanOrEqual(1680 - 1)

  await page.getByTestId('tab-activities').click()
  const navigator = await page.getByTestId('activity-navigator').boundingBox()
  expect(navigator!.width).toBeLessThanOrEqual(root.width + 1)
  await page.getByTestId('library-card-triage').click()
  await expect(page.getByTestId('activity-editor')).toBeVisible()

  const editor = await page.getByTestId('activity-editor').boundingBox()
  expect(editor!.width).toBeLessThanOrEqual(root.width + 1)
  expect(editor!.width).toBeGreaterThanOrEqual(1680 - 32)

  // The Activities tab shows the activities as a grid across the main area.
  await page.getByTestId('tab-activities').click()
  const activities = await page.getByTestId('activity-navigator').boundingBox()
  expect(activities!.width).toBeLessThanOrEqual(root.width + 1)
  const grid = await page.getByTestId('library-view-activity').boundingBox()
  expect(grid!.width).toBeLessThanOrEqual(root.width + 1)
  expect(grid!.width).toBeGreaterThanOrEqual(1680 - 32)
})

test('the intervention table lists segments as sub-rows, filters, and opens one', async ({
  page,
}) => {
  await projectWithActivity(page, 'Table guideline')
  await page.getByTestId('add-intervention').click()
  await page.getByTestId('add-intervention').click()
  await addSegment(page, 'triage')
  await openTab(page, 'general')
  await page.getByTestId('iv-labels-intervention').fill('malaria,')
  await closeEditor(page)

  // Rows stack in one table; the segment is a sub-row, expanded by default.
  const first = await page.getByTestId('intervention-intervention').boundingBox()
  const second = await page.getByTestId('intervention-intervention-2').boundingBox()
  expect(second!.y).toBeGreaterThan(first!.y)
  const segment = page.getByTestId('segment-entry-intervention-0')
  await expect(segment).toBeVisible()

  await page.getByTestId('expand-all-interventions').click()
  await expect(segment).toHaveCount(0)
  await page.getByTestId('expand-all-interventions').click()
  await expect(segment).toBeVisible()

  // By name or code, and by label.
  await page.getByTestId('intervention-filter').fill('intervention-2')
  await expect(page.getByTestId('intervention-intervention')).toHaveCount(0)
  await expect(page.getByTestId('intervention-intervention-2')).toBeVisible()
  await page.getByTestId('intervention-filter').fill('')
  await page.getByTestId('intervention-label-filter').click()
  await page.getByRole('option', { name: 'malaria' }).click()
  await expect(page.getByTestId('intervention-intervention')).toBeVisible()
  await expect(page.getByTestId('intervention-intervention-2')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.getByTestId('open-segment-entry-intervention-0').click()
  await expect(page.getByTestId('activity-editor')).toBeVisible()
})

test('segments are numbered and ordered within their process', async ({ page }) => {
  await projectWithActivity(page, 'Order guideline')
  await addActivity(page, 'Triage again')

  await page.getByTestId('add-intervention').click()
  // A row picks its process first, and lands at its place in the run order.
  await addSegment(page, 'triage-again', { process: 'registration' })
  await addSegment(page, 'triage')
  await addSegment(page, 'triage-again')

  await expect(page.getByTestId('segment-number-intervention-0')).toHaveText('100')
  await expect(page.getByTestId('segment-number-intervention-1')).toHaveText('101')
  await expect(page.getByTestId('segment-number-intervention-2')).toHaveText('300')
  await expect(page.getByTestId('segment-process-intervention-2')).toHaveValue('registration')

  await page.getByTestId('segment-down-intervention-0').click()
  await expect(page.getByTestId('segment-activity-intervention-0')).toHaveValue('triage-again')
  await expect(page.getByTestId('segment-number-intervention-0')).toHaveText('100')
  // Down stops at the end of the process: registration is not crossed.
  await expect(page.getByTestId('segment-down-intervention-1')).toBeDisabled()
})

// fix/20261207-follow-up-start-lost.md
test('edits an event start in the intervention settings and it survives a reload', async ({
  page,
}) => {
  await projectWithActivity(page, 'Event start guideline')
  await page.getByTestId('add-intervention').click()
  await addSegment(page, 'triage')
  await closeEditor(page)

  await page.getByTestId('add-intervention').click()
  await addSegment(page, 'triage', { iv: 'intervention-2' })

  await openTab(page, 'starts', 'intervention-2')
  await expect(page.getByTestId('iv-on-demand-intervention-2')).toBeChecked()
  await page.getByTestId('iv-es-add-intervention-2').click()
  await expect(page.getByTestId('iv-on-demand-intervention-2')).not.toBeChecked()
  await expect(page.getByTestId('iv-cql-intervention-2')).toHaveCount(0)
  await page.getByTestId('iv-es-parent-intervention-2-0').selectOption('intervention')
  await page.getByTestId('iv-es-due-intervention-2-0').fill('3 d')
  await page.getByTestId('iv-es-window-before-intervention-2-0').fill('1 d')
  await page.getByTestId('iv-es-condition-intervention-2-0').fill('AgeInMonths() < 60')
  await closeEditor(page, 'intervention-2')

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()

  await page.getByTestId('configure-intervention-intervention-2').click()
  await openTab(page, 'starts', 'intervention-2')
  await expect(page.getByTestId('iv-on-demand-intervention-2')).not.toBeChecked()
  await expect(page.getByTestId('iv-es-parent-intervention-2-0')).toHaveValue('intervention')
  await expect(page.getByTestId('iv-es-due-intervention-2-0')).toHaveValue('3 d')
  await expect(page.getByTestId('iv-es-window-before-intervention-2-0')).toHaveValue('1 d')
  // A CQL field with a value opens as its readable view.
  await page.getByTestId('iv-es-condition-intervention-2-0-edit').click()
  await expect(page.getByTestId('iv-es-condition-intervention-2-0')).toHaveText(
    'AgeInMonths() < 60',
  )
  // The description is left alone: the start is not turned into text.
  await expect(page.getByTestId('intervention-intervention-2')).not.toContainText('Follow-up of')
})
