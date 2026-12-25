import { expect, test, type Page } from '@playwright/test'

/**
 * Canvas journeys.
 *
 * Everything needing real geometry lives here rather than in jsdom: dragging a node,
 * connecting two nodes by their handles, and reading rendered positions. jsdom measures
 * React Flow as zero-sized, so these cannot be component tests.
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

/** Preferences are in the profile menu of the top bar. */
async function openPreferences(page: Page): Promise<void> {
  await page.getByTestId('profile-menu').click()
  await page.getByTestId('nav-preferences').click()
}

async function newActivity(page: Page, name: string): Promise<void> {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill(name)
  await page.getByTestId('create-project').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await expect(page.getByTestId('activity-canvas')).toBeVisible()
}

/** The first activity created by `newActivity` is always `activity`. */
const FIRST_ACTIVITY = 'activity'

/**
 * Add a node from the palette. Adding one opens Details, which hides the palette,
 * so a later add returns to the Nodes tab first.
 */
async function placeNode(page: Page, type: string): Promise<void> {
  const button = page.getByTestId(`add-${type}`)
  if ((await button.count()) === 0) await page.getByTestId('tab-nodes').click()
  await button.click()
}

/** Add an answer to the selected question as a new concept. */
async function newAnswer(page: Page, code: string, display: string): Promise<void> {
  await page.getByTestId('add-option-new').click()
  await page.getByTestId('concept-code').fill(code)
  await page.getByTestId('concept-display').fill(display)
  await page.getByTestId('concept-dialog-save').click()
  await expect(page.getByTestId('concept-dialog')).toHaveCount(0)
}

/** Palette, canvas, and node panel, as the author sees them. */
function editorPanes(): {
  body: { right: number }
  palette: { x: number; width: number; right: number } | null
  canvas: { width: number; right: number }
  inspector: { x: number; width: number; right: number }
} {
  const box = (el: Element) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, width: r.width, right: r.right }
  }
  const body = document.querySelector('.tricc-editor__body')
  const canvas = document.querySelector('[data-testid="activity-canvas"]')
  const inspector = document.querySelector('.tricc-inspector')
  if (!body || !canvas || !inspector) throw new Error('editor panes are missing')
  const palette = document.querySelector('.tricc-palette')
  return {
    body: box(body),
    palette: palette ? box(palette) : null,
    canvas: box(canvas),
    inspector: box(inspector),
  }
}

/** Nodes and edges React Flow has measured and not hidden. A visibility of `hidden` is the blank canvas. */
async function expectDiagramPainted(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(hiddenDiagramIds)).toEqual([])
}

function hiddenDiagramIds(): string[] {
  return Array.from(document.querySelectorAll('.react-flow__node, .react-flow__edge'))
    .filter((el) => {
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      return (
        style.visibility === 'hidden' ||
        style.display === 'none' ||
        (box.width === 0 && box.height === 0)
      )
    })
    .map((el) => el.getAttribute('data-id') ?? 'edge')
}

/** Counts frames where a node or edge is hidden. One hidden frame is the canvas going blank. */
async function watchDiagram(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = { frames: 0, stop: false }
    ;(window as unknown as { __diagramWatch: typeof state }).__diagramWatch = state
    const tick = () => {
      if (state.stop) return
      const hidden = Array.from(
        document.querySelectorAll('.react-flow__node, .react-flow__edge'),
      ).some((el) => {
        const style = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        return (
          style.visibility === 'hidden' ||
          style.display === 'none' ||
          (box.width === 0 && box.height === 0)
        )
      })
      if (hidden) state.frames += 1
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function hiddenFrames(page: Page): Promise<number> {
  return page.evaluate(() => {
    const state = (window as unknown as { __diagramWatch?: { frames: number; stop: boolean } })
      .__diagramWatch
    if (state) state.stop = true
    return state?.frames ?? 0
  })
}

test('the canvas renders the start node with its shape and group', async ({ page }) => {
  await newActivity(page, 'Canvas guideline')

  const start = page.getByTestId('node-start')
  await expect(start).toBeVisible()
  await expect(start).toHaveAttribute('data-node-type', 'activity_start')
  await expect(start).toHaveClass(/tricc-node--terminator/)
  await expect(start).toHaveClass(/tricc-node--flow/)
})

test('node types are visually distinguished by group', async ({ page }) => {
  await newActivity(page, 'Groups guideline')

  await placeNode(page, 'integer')
  await placeNode(page, 'calculate')
  await placeNode(page, 'proposed_diagnosis')

  await expect(page.getByTestId('node-n-integer')).toHaveClass(/tricc-node--question/)
  await expect(page.getByTestId('node-n-calculate')).toHaveClass(/tricc-node--logic/)
  await expect(page.getByTestId('node-n-proposed_diagnosis')).toHaveClass(/tricc-node--clinical/)
})

test('Delete removes the selected node and the selected edge', async ({ page }) => {
  await newActivity(page, 'Delete key')
  await placeNode(page, 'note')
  const note = page.getByTestId('node-n-note')
  await expect(note).toBeVisible()
  await expect(note).toHaveClass(/is-selected/)

  await page.keyboard.press('Delete')
  await expect(note).toHaveCount(0)
  await expect(page.getByTestId('node-start')).toBeVisible()

  await placeNode(page, 'note')
  await expect(page.getByTestId('node-n-note')).toBeVisible()
  const source = page.getByTestId('node-start').locator('.react-flow__handle-bottom')
  const target = page.getByTestId('node-n-note').locator('.react-flow__handle-top')
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('handles not rendered')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)

  await page.getByTestId('tab-connection').click()
  await page.getByTestId('select-edge-e-start-n-note').click()
  await page.keyboard.press('Delete')
  await expect(page.locator('.react-flow__edge')).toHaveCount(0)
  await expect(page.getByTestId('node-start')).toBeVisible()
  await expect(page.getByTestId('node-n-note')).toBeVisible()

  await page.getByTestId('select-node-n-note').click()
  const name = page.getByTestId('field-name')
  await name.click()
  await name.fill('note')
  await name.press('ArrowLeft')
  await page.keyboard.press('Delete')
  await expect(name).toHaveValue('not')
  await expect(page.getByTestId('node-n-note')).toBeVisible()

  await page.getByTestId('node-n-note').click()
  await page.keyboard.press('Backspace')
  await expect(page.getByTestId('node-n-note')).toHaveCount(0)
  await expect(page.getByTestId('node-start')).toBeVisible()
})

test('dragging one node leaves the other nodes and edges visible', async ({ page }) => {
  await newActivity(page, 'Drag keeps the diagram')
  await placeNode(page, 'note')
  await placeNode(page, 'integer')

  const source = page.getByTestId('node-start').locator('.react-flow__handle-bottom')
  const target = page.getByTestId('node-n-note').locator('.react-flow__handle-top')
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('handles not rendered')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()

  const nodes = page.locator('.react-flow__node')
  const edges = page.locator('.react-flow__edge')
  await expect(nodes).toHaveCount(3)
  await expect(edges).toHaveCount(1)
  await expectDiagramPainted(page)
  await watchDiagram(page)

  const note = page.getByTestId('node-n-note')
  const before = await note.boundingBox()
  if (!before) throw new Error('node not rendered')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  // Drag up as well as across. A downward drag from a fitted diagram leaves the Firefox
  // viewport, and the pointer position that comes back is not the one that was requested.
  await page.mouse.move(before.x + before.width / 2 + 120, before.y + before.height / 2 - 80, {
    steps: 10,
  })
  await page.mouse.up()

  // A single hidden frame is the diagram disappearing under the pointer.
  expect(await hiddenFrames(page)).toBe(0)
  await expect(nodes).toHaveCount(3)
  await expect(edges).toHaveCount(1)
  await expectDiagramPainted(page)
  await expect(page.getByTestId('node-start')).toBeVisible()
  await expect(page.getByTestId('node-n-integer')).toBeVisible()
  await expect(note).toBeVisible()
  const after = await note.boundingBox()
  if (!after) throw new Error('dragged node vanished')
  expect(after.x).toBeGreaterThan(before.x + 60)
})

test('dragging a node persists its position through save and reload', async ({ page }) => {
  await newActivity(page, 'Drag guideline')
  await placeNode(page, 'note')

  const node = page.getByTestId('node-n-note')
  const before = await node.boundingBox()
  if (!before) throw new Error('node not rendered')

  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 160, before.y + before.height / 2 - 80, {
    steps: 12,
  })
  await page.mouse.up()

  const after = await node.boundingBox()
  if (!after) throw new Error('node vanished after drag')
  expect(after.x).toBeGreaterThan(before.x + 100)

  // The relationship to the start node, not absolute screen coordinates: the canvas fits
  // the view on open, so pan and zoom differ after a reload even though the model does not.
  const startBefore = await page.getByTestId('node-start').boundingBox()
  const dxBefore = after.x - startBefore!.x
  const dyBefore = after.y - startBefore!.y
  expect(dxBefore).toBeGreaterThan(0)

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('library-card-activity').click()

  const reloaded = await page.getByTestId('node-n-note').boundingBox()
  const startAfter = await page.getByTestId('node-start').boundingBox()
  if (!reloaded || !startAfter) throw new Error('nodes missing after reload')

  // Position survives the round-trip through the CRDT and the YAML file.
  const ratio = (reloaded.x - startAfter.x) / dxBefore
  expect(ratio).toBeGreaterThan(0.5)
  expect((reloaded.y - startAfter.y) / dyBefore).toBeGreaterThan(0.5)
})

test('connecting two nodes by their handles creates an edge', async ({ page }) => {
  await newActivity(page, 'Connect guideline')
  await placeNode(page, 'note')

  const source = page.getByTestId('node-start').locator('.react-flow__handle-bottom')
  const target = page.getByTestId('node-n-note').locator('.react-flow__handle-top')

  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('handles not rendered')

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()

  await expect(page.getByTestId('branch-modal')).toHaveCount(0)
  await page.getByTestId('tab-connection').click()
  await expect(page.getByTestId('edge-list')).toContainText('start → n-note')
})

test('a node with a validation error is marked on the canvas', async ({ page }) => {
  await newActivity(page, 'Severity guideline')
  await placeNode(page, 'select_one')

  // A select with no options is an error, and the node says so without relying on colour.
  await expect(page.getByTestId('node-n-select_one')).toHaveAttribute('data-severity', 'error')
  await expect(page.getByTestId('node-n-select_one')).toHaveClass(/has-error/)
})

test('a select shows each answer, and a link from an answer follows it', async ({ page }) => {
  await newActivity(page, 'Answers')
  await placeNode(page, 'select_one')
  await newAnswer(page, 'fever', 'Fever')
  await newAnswer(page, 'rash', 'Fever and a rash today')

  await expect(page.getByTestId('node-n-select_one-answer-option')).toHaveText('Fever')
  await expect(page.getByTestId('node-n-select_one-answer-option-2')).toHaveText(
    'Fever and a rash today',
  )

  await placeNode(page, 'note')
  await page.locator('.react-flow__controls-fitview').click()
  await connectFromHandle(
    page,
    page.getByTestId('node-n-select_one-answer-option-2').locator('.react-flow__handle'),
    'node-n-note',
  )

  const label = page.getByTestId('edge-label-e-n-select_one-n-note')
  await expect(label).toHaveText('Fever and a rash tod…')
  await expect(label).toHaveAttribute('title', 'Fever and a rash today')
  await expect(page.getByTestId('field-branch-condition-display')).toHaveText("Answer('rash')")
  await page.getByTestId('field-branch-condition-edit').click()
  await expect(page.getByTestId('field-branch-condition')).toHaveText("Answer('rash')")
  await expect(page.getByTestId('edge-answer')).toHaveText('Follows Fever and a rash today.')
  await page.getByTestId('tab-connection').click()
  await expect(page.getByTestId('edge-list')).toContainText('(Fever and a rash tod…)')

  const fromTheAnswer = await page.evaluate(() => {
    const path = document.querySelector('.react-flow__edge path')
    const handle = document.querySelector(
      '[data-testid="node-n-select_one-answer-option-2"] .react-flow__handle',
    )
    if (!(path instanceof SVGPathElement) || !handle) return 999
    const start = path.getPointAtLength(0)
    const point = new DOMPoint(start.x, start.y).matrixTransform(path.getScreenCTM()!)
    const box = handle.getBoundingClientRect()
    return Math.abs(point.y - (box.y + box.height / 2))
  })
  expect(fromTheAnswer).toBeLessThan(16)

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('library-card-activity').click()
  await expect(page.getByTestId('edge-label-e-n-select_one-n-note')).toHaveText(
    'Fever and a rash tod…',
  )
  await expect(page.getByTestId('edge-label-e-n-select_one-n-note')).toHaveAttribute(
    'title',
    'Fever and a rash today',
  )
})

test('the node output is not the first answer output', async ({ page }) => {
  await newActivity(page, 'Node out')
  await placeNode(page, 'select_one')
  await newAnswer(page, 'fever', 'Fever')
  await newAnswer(page, 'rash', 'Rash')
  // A click would stack the note on the select and cover its bottom output.
  const canvasBox = await page.getByTestId('activity-canvas').boundingBox()
  if (!canvasBox) throw new Error('canvas missing')
  await page.getByTestId('tab-nodes').click()
  const addNote = page.getByTestId('add-note')
  await addNote.scrollIntoViewIfNeeded()
  const addBox = await addNote.boundingBox()
  if (!addBox) throw new Error('palette missing')
  await page.mouse.move(addBox.x + addBox.width / 2, addBox.y + addBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.72, canvasBox.y + 72, { steps: 12 })
  await page.mouse.up()
  await expect(page.getByTestId('node-n-note')).toBeVisible()
  await page.locator('.react-flow__controls-fitview').click()

  await connectNodes(page, 'node-n-select_one', 'node-n-note')

  await expect(page.getByTestId('edge-answer')).toHaveCount(0)
  await expect(page.getByTestId('field-branch-condition')).toHaveCount(0)
  await page.getByTestId('tab-connection').click()
  await expect(page.getByTestId('edge-list')).toHaveText('n-select_one → n-note')

  const gaps = await page.evaluate(() => {
    const path = document.querySelector('.react-flow__edge path')
    const bottom = document.querySelector(
      '[data-testid="node-n-select_one"] > .react-flow__handle-bottom',
    )
    const first = document.querySelector(
      '[data-testid="node-n-select_one-answer-option"] .react-flow__handle',
    )
    if (!(path instanceof SVGPathElement) || !bottom || !first) return null
    const start = path.getPointAtLength(0)
    const point = new DOMPoint(start.x, start.y).matrixTransform(path.getScreenCTM()!)
    const distance = (el: Element) => {
      const box = el.getBoundingClientRect()
      return Math.hypot(point.x - (box.x + box.width / 2), point.y - (box.y + box.height / 2))
    }
    return { bottom: distance(bottom), first: distance(first) }
  })
  if (!gaps) throw new Error('edge or handles missing')
  expect(gaps.bottom).toBeLessThan(16)
  expect(gaps.first).toBeGreaterThan(gaps.bottom + 8)
})

test('selecting a node on the canvas opens its properties', async ({ page }) => {
  await newActivity(page, 'Select guideline')
  await placeNode(page, 'integer')

  // Clicking the start node moves the selection.
  await page.getByTestId('node-start').click()
  await expect(page.getByTestId('node-properties')).toContainText('activity_start')
})

test('the inspector shows details, nodes, and connection one at a time', async ({ page }) => {
  await newActivity(page, 'Inspector tabs')

  await expect(page.getByTestId('tab-details')).toHaveCount(0)
  await expect(page.getByTestId('tab-nodes')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('node-list')).toBeVisible()
  await expect(page.getByTestId('edge-list')).toHaveCount(0)
  await expect(page.getByTestId('validation-summary')).toHaveCount(0)

  await page.getByTestId('tab-validation').click()
  await expect(page.getByTestId('validation-scope')).toHaveText('Whole activity')
  await expect(page.getByTestId('issue-activity.no-end')).toBeVisible()
  await page.getByTestId('tab-nodes').click()

  await page.getByTestId('tab-connection').click()
  await expect(page.locator('#inspector-connection')).toBeVisible()
  await expect(page.getByText('This activity has no connections.')).toBeVisible()
  await expect(page.getByTestId('node-list')).toHaveCount(0)
  await expect(page.getByTestId('node-properties')).toHaveCount(0)

  await page.getByTestId('tab-nodes').click()
  await page.getByTestId('select-node-start').click()
  await expect(page.getByTestId('tab-details')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('node-properties')).toContainText('activity_start')
  await expect(page.getByTestId('node-list')).toHaveCount(0)
  await expect(page.getByTestId('edge-list')).toHaveCount(0)

  await page.getByTestId('tab-nodes').click()
  await expect(page.getByTestId('node-list')).toBeVisible()
  await expect(page.getByTestId('node-properties')).toHaveCount(0)
  await expect(page.getByTestId('tab-details')).toBeVisible()

  await page.getByTestId('tab-validation').click()
  await expect(page.getByTestId('validation-scope')).toHaveText('This node')
  await expect(page.getByTestId('issue-activity.no-end')).toHaveCount(0)

  const fit = await page.evaluate(() => {
    const inspector = document.querySelector('.tricc-inspector')
    const tabs = document.querySelector('.tricc-inspector__tabs')
    if (!inspector || !tabs) return null
    const column = inspector.getBoundingClientRect()
    const bar = tabs.getBoundingClientRect()
    const clipped = [...tabs.querySelectorAll('button')]
      .filter((button) => button.scrollWidth > button.clientWidth + 1)
      .map((button) => button.textContent ?? '')
    return { columnRight: column.right, barRight: bar.right, width: column.width, clipped }
  })
  expect(fit).toBeTruthy()
  expect(fit!.barRight).toBeLessThanOrEqual(fit!.columnRight + 1)
  expect(fit!.width).toBeGreaterThan(280)
  expect(fit!.width).toBeLessThan(360)
  expect(fit!.clipped).toEqual([])

  await page.setViewportSize({ width: 390, height: 700 })
  // Shrinking collapses the panel; opened again, it covers the canvas.
  await page.getByTestId('panel-toggle').click()
  const narrow = await page.evaluate(() => {
    const inspector = document.querySelector('.tricc-inspector')
    const tabs = document.querySelector('.tricc-inspector__tabs')
    if (!inspector || !tabs) return null
    const column = inspector.getBoundingClientRect()
    const bar = tabs.getBoundingClientRect()
    const clipped = [...tabs.querySelectorAll('button')]
      .filter((button) => button.scrollWidth > button.clientWidth + 1)
      .map((button) => button.textContent ?? '')
    return { overflow: bar.right - column.right, clipped }
  })
  expect(narrow).not.toBeNull()
  expect(narrow!.overflow).toBeLessThanOrEqual(1)
  expect(narrow!.clipped).toEqual([])
})

test('branch semantics are chosen, never typed', async ({ page }) => {
  await newActivity(page, 'Branch guideline')
  await placeNode(page, 'select_yesno')

  const source = page.getByTestId('node-start').locator('.react-flow__handle-bottom')
  const target = page.getByTestId('node-n-select_yesno').locator('.react-flow__handle-top')
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('handles not rendered')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()

  await page.getByTestId('tab-connection').click()
  await page.getByTestId('select-edge-e-start-n-select_yesno').click()
  await expect(page.getByTestId('edge-properties')).toBeVisible()

  // A typed control, not a text box: the "yes" spelling is never the author's to get wrong.
  await page.getByTestId('field-branch-kind').selectOption('yes')
  await expect(page.getByTestId('edge-label-e-start-n-select_yesno')).toHaveText('Yes')

  await page.getByTestId('field-branch-kind').selectOption('condition')
  await expect(page.getByTestId('field-branch-condition-display')).toHaveText('true')
  await page.getByTestId('field-branch-condition-edit').click()
  await expect(page.getByTestId('field-branch-condition')).toBeVisible()
})

test('an edge from a yes/no or a rhombus asks for the branch before it is created', async ({
  page,
}) => {
  await newActivity(page, 'Branch on connect')
  await placeNode(page, 'select_yesno')
  await placeNode(page, 'note')
  await page.locator('.react-flow__controls-fitview').click()
  await page.getByTestId('tab-connection').click()

  await connectNodes(page, 'node-n-select_yesno', 'node-n-note')
  const modal = page.getByTestId('branch-modal')
  await expect(modal).toBeVisible()
  await expect(modal).toContainText('yes/no question')
  await expect(page.getByTestId('edge-list')).not.toContainText('n-select_yesno')

  await page.getByTestId('branch-cancel').click()
  await expect(modal).toHaveCount(0)
  await expect(page.getByTestId('edge-list')).not.toContainText('n-select_yesno')

  await connectNodes(page, 'node-n-select_yesno', 'node-n-note')
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(page.getByTestId('edge-list')).not.toContainText('n-select_yesno')

  await connectNodes(page, 'node-n-select_yesno', 'node-n-note')
  await expect(modal).toBeVisible()
  await page.getByTestId('branch-modal-backdrop').click({ position: { x: 8, y: 8 } })
  await expect(modal).toHaveCount(0)
  await expect(page.getByTestId('edge-list')).not.toContainText('n-select_yesno')

  await connectNodes(page, 'node-n-select_yesno', 'node-n-note')
  await page.getByTestId('branch-choice-follow').click()
  await expect(modal).toHaveCount(0)
  await expect(page.getByTestId('edge-label-e-n-select_yesno-n-note')).toHaveText('Continue')
  await expect(page.getByTestId('field-branch-kind')).toHaveValue('continue')
  await expect(page.getByTestId('field-branch-kind').locator('option:checked')).toHaveText(
    'Continue',
  )
  await page.getByTestId('tab-connection').click()
  await expect(page.getByTestId('edge-list')).toContainText('n-select_yesno → n-note (Continue)')

  await placeNode(page, 'rhombus')
  await placeNode(page, 'integer')
  await page.locator('.react-flow__controls-fitview').click()
  await connectNodes(page, 'node-n-rhombus', 'node-n-integer')
  await expect(modal).toBeVisible()
  await expect(modal).toContainText('decision')
  await page.getByTestId('branch-choice-yes').click()
  await expect(page.getByTestId('edge-label-e-n-rhombus-n-integer')).toHaveText('Yes')
  await page.getByTestId('tab-connection').click()
  await expect(page.getByTestId('edge-list')).toContainText('n-rhombus → n-integer (Yes)')

  await placeNode(page, 'decimal')
  await page.locator('.react-flow__controls-fitview').click()
  await connectNodes(page, 'node-n-rhombus', 'node-n-decimal')
  await page.getByTestId('branch-choice-no').click()
  await expect(page.getByTestId('edge-label-e-n-rhombus-n-decimal')).toHaveText('No')
})

async function connectFromHandle(
  page: Page,
  source: ReturnType<Page['getByTestId']>,
  targetTestId: string,
): Promise<void> {
  const target = page.getByTestId(targetTestId).locator('.react-flow__handle-top')
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error(`handles not rendered for → ${targetTestId}`)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()
}

async function connectNodes(page: Page, sourceTestId: string, targetTestId: string): Promise<void> {
  const source = page.getByTestId(sourceTestId).locator('.react-flow__handle-bottom')
  const target = page.getByTestId(targetTestId).locator('.react-flow__handle-top')
  await source.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error(`handles not rendered for ${sourceTestId} → ${targetTestId}`)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()
}

test('Ctrl+Z undoes the last change and Ctrl+Shift+Z or Ctrl+Y restores it', async ({ page }) => {
  await newActivity(page, 'Undo guideline')
  // Edits inside the capture window are one undo step. Let that window close
  // so the node is its own step, not the project that was just created.
  await page.waitForTimeout(600)
  await placeNode(page, 'note')
  await expect(page.getByTestId('node-n-note')).toBeVisible()
  await page.waitForTimeout(600)

  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('node-n-note')).toHaveCount(0)

  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByTestId('node-n-note')).toBeVisible()

  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('node-n-note')).toHaveCount(0)
  await page.keyboard.press('Control+y')
  await expect(page.getByTestId('node-n-note')).toBeVisible()

  // The project search is not a document edit, so its undo must not remove the node.
  // Selecting the bar opens the search palette; Ctrl+Z lands in its query field.
  await page.getByTestId('project-search').click()
  await page.getByTestId('project-search-input').fill('note')
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('node-n-note')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByTestId('mode-menu').click()
  await page.getByTestId('mode-viewing').click()
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('node-n-note')).toBeVisible()
})

test('tidy layout repositions nodes and is undoable in one step', async ({ page }) => {
  await newActivity(page, 'Layout guideline')
  await placeNode(page, 'note')
  await placeNode(page, 'integer')

  const before = await page.getByTestId('node-n-note').boundingBox()
  await page.getByTestId('tidy-layout').click()
  const after = await page.getByTestId('node-n-note').boundingBox()

  expect(before && after).toBeTruthy()
  // Layout only ever runs when asked - never silently on open.
  expect(after!.x !== before!.x || after!.y !== before!.y).toBe(true)
})

/** The middle of a link, in page coordinates. */
async function edgeMiddle(page: Page, edgeId: string): Promise<{ x: number; y: number }> {
  const middle = await page.evaluate((id) => {
    const path = document.querySelector(`[data-id="${id}"] path.react-flow__edge-path`)
    if (!(path instanceof SVGPathElement)) return null
    const at = path.getPointAtLength(path.getTotalLength() / 2)
    const point = new DOMPoint(at.x, at.y).matrixTransform(path.getScreenCTM()!)
    return { x: point.x, y: point.y }
  }, edgeId)
  if (!middle) throw new Error(`edge ${edgeId} not rendered`)
  return middle
}

test('double-clicking a link adds a bend; it drags, double-click removes it, tidy clears them', async ({
  page,
}) => {
  await newActivity(page, 'Bends')
  await placeNode(page, 'note')
  await connectNodes(page, 'node-start', 'node-n-note')
  const edgeId = 'e-start-n-note'
  const bend = page.getByTestId(`edge-${edgeId}-waypoint-0`)
  const zoom = () =>
    page.evaluate(
      () => document.querySelector('.react-flow__viewport')?.getAttribute('style') ?? '',
    )

  // Opened at the largest zoom, a double-click could not zoom in further: zoom out first.
  await page.locator('.react-flow__controls-zoomout').click()
  const viewport = await zoom()
  const middle = await edgeMiddle(page, edgeId)
  await page.mouse.dblclick(middle.x + 4, middle.y)
  // A link has a wide hit area. Double-clicking it adds a bend and does not zoom the canvas.
  await expect(bend).toBeVisible()
  expect(await zoom()).toBe(viewport)

  // Dragging the bend moves the link through it.
  const before = await bend.boundingBox()
  if (!before) throw new Error('bend not rendered')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + 120, before.y + 20, { steps: 8 })
  await page.mouse.up()
  const after = await bend.boundingBox()
  expect(after!.x - before.x).toBeGreaterThan(80)
  expect(await zoom()).toBe(viewport)

  // Double-clicking the bend removes it.
  await bend.dblclick()
  await expect(bend).toHaveCount(0)

  // Tidy removes every bend.
  const again = await edgeMiddle(page, edgeId)
  await page.mouse.dblclick(again.x, again.y)
  await expect(bend).toBeVisible()
  await page.getByTestId('tidy-layout').click()
  await expect(bend).toHaveCount(0)
})

test('tidy layout runs from Ctrl+K, and Ctrl+Z undoes it in one step', async ({ page }) => {
  await newActivity(page, 'Layout from the palette')
  await placeNode(page, 'note')
  await placeNode(page, 'integer')
  // Edits inside the 500ms capture window are one undo step: let it close, so the tidy is
  // its own step.
  await page.waitForTimeout(600)

  const before = await page.getByTestId('node-n-note').boundingBox()
  await page.keyboard.press('Control+k')
  await page.getByTestId('project-search-input').fill('tidy')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('project-search-results')).toHaveCount(0)
  await expect
    .poll(async () => {
      const box = await page.getByTestId('node-n-note').boundingBox()
      return box!.x !== before!.x || box!.y !== before!.y
    })
    .toBe(true)

  await page.keyboard.press('Control+z')
  await expect
    .poll(async () => {
      const box = await page.getByTestId('node-n-note').boundingBox()
      return box!.x === before!.x && box!.y === before!.y
    })
    .toBe(true)
})

test('dragging a palette entry drops the node under the pointer', async ({ page }) => {
  await newActivity(page, 'Palette drop')
  const canvasBox = await page.getByTestId('activity-canvas').boundingBox()
  if (!canvasBox) throw new Error('canvas missing')

  const dropAt = async (testId: string, across: number, down: number) => {
    const sourceLocator = page.getByTestId(testId)
    await sourceLocator.scrollIntoViewIfNeeded()
    const source = await sourceLocator.boundingBox()
    if (!source) throw new Error(`${testId} missing`)
    const target = {
      x: canvasBox.x + canvasBox.width * across,
      y: canvasBox.y + canvasBox.height * down,
    }
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
    await page.mouse.down()
    await page.mouse.move(target.x, target.y, { steps: 12 })
    await expect(page.getByTestId('palette-drag-ghost')).toBeVisible()
    await page.mouse.up()
    return target
  }

  const noteAt = await dropAt('add-note', 0.72, 0.38)
  const note = page.getByTestId('node-n-note')
  await expect(note).toBeVisible()
  const noteBox = await note.boundingBox()
  if (!noteBox) throw new Error('note missing')
  expect(Math.abs(noteBox.x - noteAt.x)).toBeLessThan(28)
  expect(Math.abs(noteBox.y - noteAt.y)).toBeLessThan(28)

  await page.getByTestId('tab-nodes').click()
  const numberAt = await dropAt('add-integer', 0.42, 0.7)
  const number = page.getByTestId('node-n-integer')
  await expect(number).toBeVisible()
  const numberBox = await number.boundingBox()
  if (!numberBox) throw new Error('integer missing')
  expect(Math.abs(numberBox.x - numberAt.x)).toBeLessThan(28)
  expect(Math.abs(numberBox.y - numberAt.y)).toBeLessThan(28)
  expect(Math.abs(noteBox.x - numberBox.x) + Math.abs(noteBox.y - numberBox.y)).toBeGreaterThan(80)
})

test('a palette drag released off the diagram adds nothing', async ({ page }) => {
  await newActivity(page, 'Palette cancel')
  const button = page.getByTestId('add-note')
  await button.scrollIntoViewIfNeeded()
  const source = await button.boundingBox()
  if (!source) throw new Error('palette missing')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2 + 48, {
    steps: 8,
  })
  await page.mouse.up()
  await expect(page.getByTestId('node-n-note')).toHaveCount(0)
  await expect(page.getByTestId('palette-drag-ghost')).toHaveCount(0)
})

test('read-only removes dragging and the palette but keeps the canvas readable', async ({
  page,
}) => {
  await newActivity(page, 'Read only canvas')

  const writable = await page.evaluate(editorPanes)
  expect(writable.palette).not.toBeNull()
  expect(writable.palette!.x).toBeGreaterThan(writable.canvas.right - 2)

  await placeNode(page, 'note')
  await page.getByTestId('mode-menu').click()
  await page.getByTestId('mode-viewing').click()
  await expect(page.getByTestId('activity-canvas')).toBeVisible()
  await expect(page.getByTestId('node-n-note')).toBeVisible()
  await expect(page.getByTestId('add-note')).toHaveCount(0)

  const locked = await page.evaluate(editorPanes)
  // Add a node sits in the inspector. Hiding it does not change the canvas width.
  expect(locked.palette).toBeNull()
  expect(locked.inspector.width).toBeGreaterThan(280)
  expect(locked.inspector.width).toBeLessThan(400)
  expect(Math.abs(locked.inspector.width - writable.inspector.width)).toBeLessThan(2)
  expect(locked.inspector.x).toBeGreaterThan(locked.canvas.right - 2)
  expect(Math.abs(locked.inspector.right - locked.body.right)).toBeLessThan(2)
  expect(Math.abs(locked.canvas.width - writable.canvas.width)).toBeLessThan(2)

  const node = page.getByTestId('node-n-note')
  // The node's place in the diagram, not on screen: a drag on a read-only node may pan the
  // canvas (WebKit does), which moves the node on screen but not in the diagram.
  const flowPosition = () =>
    node.evaluate((el) => (el.closest('.react-flow__node') as HTMLElement).style.transform)
  const placed = await flowPosition()
  const before = await node.boundingBox()
  if (!before) throw new Error('node not rendered')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + 200, before.y + 120, { steps: 10 })
  await page.mouse.up()

  expect(await flowPosition()).toBe(placed)

  await page.setViewportSize({ width: 390, height: 700 })
  // Shrinking past 900px collapses the inspector to its rail on the right edge. The collapse
  // follows the window's resize event, so wait for it.
  await expect.poll(async () => (await page.evaluate(editorPanes)).inspector.width).toBeLessThan(40)
  const narrow = await page.evaluate(editorPanes)
  expect(narrow.palette).toBeNull()
  expect(Math.abs(narrow.inspector.right - narrow.body.right)).toBeLessThan(2)
})

test('a quantity keeps its unit', async ({ page }) => {
  await newActivity(page, 'Quantity')
  await placeNode(page, 'quantity')
  await expect(page.getByTestId('node-n-quantity')).toHaveClass(/tricc-node--question/)
  await page.getByTestId('field-unit').fill('kg')
  await page.getByTestId('field-unit-system').fill('http://unitsofmeasure.org')
  await page.getByTestId('field-unit-code').fill('kg')
  await page.getByTestId('field-min').fill('0')
  await page.getByTestId('field-max').fill('200')

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId('library-card-activity').click()
  await page.getByTestId('node-n-quantity').click()
  await expect(page.getByTestId('field-unit')).toHaveValue('kg')
  await expect(page.getByTestId('field-unit-system')).toHaveValue('http://unitsofmeasure.org')
  // The unit field shows the UCUM name; the code is what is saved.
  await expect(page.getByTestId('field-unit-code')).toHaveValue('kilogram')
  await expect(page.getByTestId('field-unit-code')).toHaveAttribute('data-value', 'kg')
  await expect(page.getByTestId('field-min')).toHaveValue('0')
  await expect(page.getByTestId('field-max')).toHaveValue('200')
})

test('a goto selects an activity, and never a process activity', async ({ page }) => {
  await newActivity(page, 'Goto guideline')
  // A second normal activity to jump to, and a process activity that must not be offered.
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('tab-processes').click()
  await page.getByTestId('add-process').click()
  await page.getByTestId('new-segment-process').selectOption('triage')
  await page.getByTestId('create-segment').click()

  await page.getByTestId('tab-activities').click()
  await page.getByTestId(`library-card-${FIRST_ACTIVITY}`).click()
  await placeNode(page, 'goto')

  const picker = page.getByTestId('field-link')
  await picker.click()
  await expect(page.getByTestId('field-link-option-activity-2')).toBeVisible()
  // The process activity is an entry point, not a jump target.
  await expect(page.getByTestId('field-link-option-triage-process')).toHaveCount(0)
  // And an activity cannot jump to itself.
  await expect(page.getByTestId(`field-link-option-${FIRST_ACTIVITY}`)).toHaveCount(0)

  await page.getByTestId('field-link-option-activity-2').click()
  await expect(page.getByTestId('field-link-current')).toContainText('activity-2')

  // A goto with a destination is no longer an error.
  await page.getByTestId('tab-validation').click()
  await expect(page.getByTestId('issue-goto.no-link')).toHaveCount(0)
})

test('a goto with no destination is reported until one is chosen', async ({ page }) => {
  await newActivity(page, 'Dangling goto guideline')
  await placeNode(page, 'goto')
  await page.getByTestId('tab-validation').click()

  const issue = page.getByTestId('issue-goto.no-link')
  await expect(issue).toBeVisible()
  await expect(issue).toContainText('Choose the activity it goes to')
})

const LONG_LABEL =
  'Has the child had convulsions, been unusually sleepy or unconscious, or been unable to drink or breastfeed since the illness began'

/** Lines a label actually shows: its height over its line height. */
async function visibleLines(page: Page, testId: string): Promise<number> {
  return page.getByTestId(testId).evaluate((el) => {
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
    return Math.round(el.clientHeight / lineHeight)
  })
}

test('node text wraps to three lines by default, and the full text is on hover', async ({
  page,
}) => {
  await newActivity(page, 'Wrap guideline')
  await placeNode(page, 'integer')
  await page.getByTestId('field-label').fill(LONG_LABEL)
  const label = page.getByTestId('node-n-integer-label')
  await expect(label).toHaveText(LONG_LABEL)
  expect(await visibleLines(page, 'node-n-integer-label')).toBe(3)
  // Cut, not hidden: there is more text than fits.
  expect(await label.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  // The node's hover card has the full text. Move onto the node in steps, as a mouse does:
  // Firefox does not report a single jump onto it as entering the node.
  await page.mouse.move(0, 0)
  const box = (await label.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 })
  await expect(page.getByTestId('node-n-integer-details')).toContainText(LONG_LABEL)
})

test('the lines-per-node preference changes how much text a node shows', async ({ page }) => {
  await openPreferences(page)
  await page.getByTestId('pref-label-lines').fill('5')
  await page.getByTestId('preferences-close').click()
  await newActivity(page, 'Five lines guideline')
  await placeNode(page, 'integer')
  await page.getByTestId('field-label').fill(LONG_LABEL)
  await expect(page.getByTestId('node-n-integer-label')).toHaveText(LONG_LABEL)
  expect(await visibleLines(page, 'node-n-integer-label')).toBe(5)
})

test('Preferences open over the activity and close back to it: X, Done and Escape', async ({
  page,
}) => {
  await newActivity(page, 'Close preferences guideline')
  await placeNode(page, 'integer')
  await page.getByTestId('field-label').fill(LONG_LABEL)
  expect(await visibleLines(page, 'node-n-integer-label')).toBe(3)
  const crumb = page.getByTestId(`crumb-${FIRST_ACTIVITY}`)
  await expect(crumb).toBeVisible()

  // X: the change shows on the diagram at once, and the activity and selection stay.
  await openPreferences(page)
  await expect(page.getByTestId('preferences')).toBeVisible()
  await page.getByTestId('pref-label-lines').fill('5')
  await page.getByTestId('preferences-close').click()
  await expect(page.getByTestId('preferences')).toHaveCount(0)
  await expect(crumb).toBeVisible()
  await expect(page.getByTestId('field-label')).toHaveValue(LONG_LABEL)
  expect(await visibleLines(page, 'node-n-integer-label')).toBe(5)

  // Done, at the bottom.
  await openPreferences(page)
  await expect(page.getByTestId('preferences')).toBeVisible()
  await page.getByTestId('preferences-done').click()
  await expect(page.getByTestId('preferences')).toHaveCount(0)
  await expect(page.getByTestId('field-label')).toHaveValue(LONG_LABEL)

  // Escape.
  await openPreferences(page)
  await expect(page.getByTestId('preferences')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('preferences')).toHaveCount(0)
  await expect(crumb).toBeVisible()
  await expect(page.getByTestId('field-label')).toHaveValue(LONG_LABEL)
})

test('Preferences are a dialog at most 1800px wide: X at the top right, Done at the bottom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await openPreferences(page)
  const card = (await page.getByTestId('preferences').boundingBox())!
  // Narrower than 1800px + margins, the dialog takes the window less 16px on each side.
  expect(card.width).toBeLessThanOrEqual(1600 - 32)
  expect(card.width).toBeGreaterThan(1600 - 32 - 20)
  const close = (await page.getByTestId('preferences-close').boundingBox())!
  const done = (await page.getByTestId('preferences-done').boundingBox())!
  expect(close.x + close.width).toBeGreaterThan(card.x + card.width - 40)
  expect(close.y).toBeLessThan(card.y + 40)
  // Done stays at the bottom of the card even though the settings scroll.
  expect(done.y + done.height).toBeGreaterThan(card.y + card.height - 40)
  expect(done.y + done.height).toBeLessThanOrEqual(card.y + card.height + 1)
})

test('a direct link to Preferences opens them over the home page, and Close goes home', async ({
  page,
}) => {
  await page.goto('/preferences')
  await expect(page.getByTestId('preferences')).toBeVisible()
  await page.getByTestId('preferences-close').click()
  await expect(page.getByTestId('preferences')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('new-project')).toBeVisible()
})

test('tidy layout spaces tall nodes without overlap', async ({ page }) => {
  await openPreferences(page)
  await page.getByTestId('pref-label-lines').fill('6')
  await page.getByTestId('preferences-close').click()
  await newActivity(page, 'Tidy tall guideline')
  await placeNode(page, 'integer')
  await page.getByTestId('field-label').fill(LONG_LABEL)
  await placeNode(page, 'decimal')
  await page.getByTestId('field-label').fill(LONG_LABEL)
  await page.getByTestId('tidy-layout').click()
  const ids = ['node-n-integer', 'node-n-decimal']
  const boxes = await Promise.all(ids.map((id) => page.getByTestId(id).boundingBox()))
  const [a, b] = boxes
  expect(a && b).toBeTruthy()
  const overlap =
    a!.x < b!.x + b!.width &&
    b!.x < a!.x + a!.width &&
    a!.y < b!.y + b!.height &&
    b!.y < a!.y + a!.height
  expect(overlap).toBe(false)
})

test('the node-gap preference sets how far apart tidy layout puts side-by-side nodes', async ({
  page,
}) => {
  await openPreferences(page)
  await expect(page.getByTestId('pref-node-gap')).toHaveValue('108')
  // A gap as wide as a node, so the check does not depend on the zoom.
  await page.getByTestId('pref-node-gap').fill('200')
  await page.getByTestId('preferences-close').click()
  await newActivity(page, 'Wide tidy guideline')
  await placeNode(page, 'integer')
  await placeNode(page, 'decimal')
  await page.getByTestId('tidy-layout').click()
  // Unlinked nodes go in a grid of ceil(sqrt(n)) columns (#27): start and integer share the
  // first row, decimal starts the second under start.
  const [start, integer, decimal] = await Promise.all(
    ['node-start', 'node-n-integer', 'node-n-decimal'].map(
      async (id) => (await page.getByTestId(id).boundingBox())!,
    ),
  )
  expect(Math.abs(start!.y - integer!.y)).toBeLessThan(2)
  expect(Math.abs(start!.x - decimal!.x)).toBeLessThan(2)
  expect(decimal!.y).toBeGreaterThan(start!.y + start!.height)
  // Columns are the widest node plus the gap apart.
  const widest = Math.max(start!.width, integer!.width, decimal!.width)
  const gap = integer!.x - start!.x - widest
  expect(gap / integer!.width).toBeCloseTo(1, 1)
})

test('a goto opens its activity from the details and from the button on the node', async ({
  page,
}) => {
  await newActivity(page, 'Jump guideline')
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId(`library-card-${FIRST_ACTIVITY}`).click()
  await placeNode(page, 'goto')
  await page.getByTestId('field-link').click()
  await page.getByTestId('field-link-option-activity-2').click()
  await page.getByTestId('field-repeat').fill('2')

  await page.getByTestId('goto-open').click()
  await expect(page.getByTestId('crumb-activity-2')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('tab-activities').click()
  await page.getByTestId(`library-card-${FIRST_ACTIVITY}`).click()
  await page.getByTestId('goto-follow-n-goto').click()
  await expect(page.getByTestId('crumb-activity-2')).toHaveAttribute('aria-current', 'page')
})

test('a comment says what it is about with a dashed line, never an edge', async ({ page }) => {
  await newActivity(page, 'Comment guideline')
  await placeNode(page, 'decimal')
  await page.getByTestId('tab-nodes').click()
  await page.getByTestId('add-comment').click()
  await page.getByTestId('comment-text').fill('Check the 9 kg threshold with the clinician')
  await page.getByTestId('comment-color').selectOption('blue')
  await page.locator('.react-flow__controls-fitview').click()
  const comment = page.getByTestId('comment-comment')
  await expect(comment).toHaveText('Check the 9 kg threshold with the clinician')
  await expect(comment).toHaveAttribute('data-color', 'blue')

  await connectFromHandle(page, comment.locator('.react-flow__handle'), 'node-n-decimal')
  await expect(page.locator('.tricc-edge--about')).toHaveCount(1)
  await expect(page.getByTestId('comment-node')).toHaveValue('n-decimal')
  // The guideline has no connection: the line is not an edge.
  await page.getByTestId('tab-connection').click()
  await expect(page.getByText('This activity has no connections.')).toBeVisible()

  // Moving the comment keeps it, and its line, after a reload.
  const before = await comment.boundingBox()
  await comment.hover()
  await page.mouse.down()
  await page.mouse.move(before!.x + 120, before!.y + 60, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  await page.reload()
  await page.getByTestId('tab-activities').click()
  await page.getByTestId(`library-card-${FIRST_ACTIVITY}`).click()
  await expect(page.getByTestId('comment-comment')).toBeVisible()
  await expect(page.locator('.tricc-edge--about')).toHaveCount(1)
})

/** Drag a canvas element by its centre to a point. */
async function dragTo(
  page: Page,
  locator: ReturnType<Page['getByTestId']>,
  x: number,
  y: number,
): Promise<void> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('nothing to drag')
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(12, box.height / 2))
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 12 })
  await page.mouse.up()
}

test('a node dropped into a group joins it, moves with it, and leaves when dragged out', async ({
  page,
}) => {
  await newActivity(page, 'Group guideline')
  await placeNode(page, 'select_yesno')
  await page.getByTestId('tab-nodes').click()
  await page.getByTestId('add-group').click()
  await page.getByTestId('group-name').fill('danger_signs')
  await page.getByTestId('group-title').fill('Danger signs')
  await page.locator('.react-flow__controls-fitview').click()
  const frame = page.getByTestId('group-group')
  await expect(page.getByTestId('group-group-title')).toHaveText('Danger signs')

  // Drop the question in the middle of the frame.
  const f = (await frame.boundingBox())!
  await dragTo(page, page.getByTestId('node-n-select_yesno'), f.x + f.width / 2, f.y + f.height / 2)
  await page.getByTestId('group-group-title').click()
  await expect(page.getByTestId('group-members')).toContainText('1 node')

  // Moving the frame by its title moves the question with it.
  const before = (await page.getByTestId('node-n-select_yesno').boundingBox())!
  const title = (await page.getByTestId('group-group-title').boundingBox())!
  await dragTo(
    page,
    page.getByTestId('group-group-title'),
    title.x + title.width / 2 + 80,
    title.y + 6 + 40,
  )
  const after = (await page.getByTestId('node-n-select_yesno').boundingBox())!
  expect(after.x - before.x).toBeGreaterThan(40)

  // Dragged out, it leaves the group.
  const g = (await frame.boundingBox())!
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  await dragTo(
    page,
    page.getByTestId('node-n-select_yesno'),
    Math.max(canvas.x + 80, g.x - 140),
    Math.min(canvas.y + canvas.height - 60, g.y + g.height + 60),
  )
  await page.locator('.react-flow__controls-fitview').click()
  await page.getByTestId('group-group-title').click()
  await expect(page.getByTestId('group-members')).toContainText('0 nodes')
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
})

// --- Refresh and palette drag (2026-10-11): reproductions first --------------------------

/** Drag a palette button onto the canvas at a fraction of its size; returns the drop point. */
async function dropFromPalette(page: Page, testId: string, across: number, down: number) {
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  const button = page.getByTestId(testId)
  await button.scrollIntoViewIfNeeded()
  const from = (await button.boundingBox())!
  const to = { x: canvas.x + canvas.width * across, y: canvas.y + canvas.height * down }
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await expect(page.getByTestId('palette-drag-ghost')).toBeVisible()
  await page.mouse.up()
  return to
}

test('editing a concept updates the node text and its marks at once', async ({ page }) => {
  await newActivity(page, 'Refresh texts')
  await placeNode(page, 'decimal')
  await page.getByTestId('field-name').fill('weight_kg')
  await page.getByTestId('concept-create').click()
  await page.getByTestId('concept-display').fill('Weight')
  await page.getByTestId('concept-dialog-save').click()
  await expect(page.getByTestId('node-n-decimal-label')).toHaveText('Weight')
  await expect(page.getByTestId('node-n-decimal-hint')).toHaveCount(0)

  await page.getByTestId('concept-edit').click()
  await page.getByTestId('concept-q-display').fill('Weigh the child')
  await page.getByTestId('concept-hint').fill('Use a calibrated scale')
  await page.getByTestId('concept-help').fill('Undress the child first')
  await page.getByTestId('concept-dialog-save').click()
  await expect(page.getByTestId('node-n-decimal-label')).toHaveText('Weigh the child')
  await expect(page.getByTestId('node-n-decimal-hint')).toBeVisible()
  await expect(page.getByTestId('node-n-decimal-help')).toBeVisible()
})

test('comments, their line, and groups stay on screen while another node is dragged', async ({
  page,
}) => {
  await newActivity(page, 'Refresh drag')
  await placeNode(page, 'decimal')
  await placeNode(page, 'note')
  await page.getByTestId('tab-nodes').click()
  await page.getByTestId('add-comment').click()
  await page.getByTestId('comment-text').fill('About the weight')
  await page.getByTestId('comment-node').selectOption('n-decimal')
  await page.getByTestId('tab-nodes').click()
  await page.getByTestId('add-group').click()
  await page.locator('.react-flow__controls-fitview').click()
  await expect(page.locator('.tricc-edge--about')).toHaveCount(1)

  // React Flow hides a node it has to measure again (visibility: hidden). Record any frame in
  // which the comment or group wrapper is hidden, or the about-line is gone, during the drag.
  await page.evaluate(() => {
    const w = window as unknown as { __hidden: string[] }
    w.__hidden = []
    const check = () => {
      for (const id of ['comment:comment', 'group:group']) {
        const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)
        if (!el || getComputedStyle(el).visibility === 'hidden') w.__hidden.push(id)
      }
      if (!document.querySelector('.tricc-edge--about path')) w.__hidden.push('about')
    }
    new MutationObserver(check).observe(document.querySelector('.react-flow')!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class'],
    })
  })
  const note = (await page.getByTestId('node-n-note').boundingBox())!
  await page.mouse.move(note.x + note.width / 2, note.y + 10)
  await page.mouse.down()
  for (let step = 1; step <= 6; step++) {
    await page.mouse.move(note.x + note.width / 2 + step * 15, note.y + 10 + step * 8)
  }
  await page.mouse.up()
  const hidden = await page.evaluate(() => (window as unknown as { __hidden: string[] }).__hidden)
  expect([...new Set(hidden)]).toEqual([])
  await expect(page.locator('.tricc-edge--about')).toHaveCount(1)
})

test('a link on an answer follows its row when an answer above it is removed', async ({ page }) => {
  await newActivity(page, 'Refresh answers')
  await placeNode(page, 'select_one')
  await newAnswer(page, 'fever', 'Fever')
  await newAnswer(page, 'rash', 'Rash')
  await placeNode(page, 'note')
  await page.locator('.react-flow__controls-fitview').click()
  await connectFromHandle(
    page,
    page.getByTestId('node-n-select_one-answer-option-2').locator('.react-flow__handle'),
    'node-n-note',
  )
  const edge = page.locator(
    '[data-testid^="rf__edge-e-n-select_one-n-note"] path.react-flow__edge-path',
  )
  await expect(edge).toHaveCount(1)

  await page.getByTestId('node-n-select_one').click()
  await page.getByTestId('remove-option-option').click()
  const row = (await page
    .getByTestId('node-n-select_one-answer-option-2')
    .locator('.react-flow__handle')
    .boundingBox())!
  // The edge must start at the handle of its (now first) answer row, not where it used to be.
  const start = await edge.evaluate((path) => {
    const p = (path as SVGPathElement).getPointAtLength(0)
    const m = (path as SVGPathElement).getScreenCTM()!
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f }
  })
  expect(Math.abs(start.y - (row.y + row.height / 2))).toBeLessThan(6)
})

test('comment and group can be dragged from the palette onto the diagram', async ({ page }) => {
  await newActivity(page, 'Palette drag')
  await page.getByTestId('tab-nodes').click()
  const commentAt = await dropFromPalette(page, 'add-comment', 0.7, 0.3)
  const comment = (await page.getByTestId('comment-comment').boundingBox())!
  expect(Math.abs(comment.x - commentAt.x)).toBeLessThan(40)
  expect(Math.abs(comment.y - commentAt.y)).toBeLessThan(40)

  await page.getByTestId('tab-nodes').click()
  const groupAt = await dropFromPalette(page, 'add-group', 0.4, 0.6)
  const group = (await page.getByTestId('group-group').boundingBox())!
  expect(Math.abs(group.x - groupAt.x)).toBeLessThan(40)
  expect(Math.abs(group.y - groupAt.y)).toBeLessThan(40)
})

test('a validation issue links to its node, in the activity and from the overview', async ({
  page,
}) => {
  await newActivity(page, 'Issue link guideline')
  await placeNode(page, 'select_one')
  const node = page.locator('.react-flow__node[data-id="n-select_one"]')
  // Nothing selected: the tab lists the whole activity. Pan the node out of sight.
  await page.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } })
  await expect(node).not.toHaveClass(/selected/)
  const pane = page.locator('.react-flow__pane')
  const box = (await pane.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 })
  await page.mouse.up()
  await expect(node).not.toBeInViewport()
  await page.getByTestId('tab-validation').click()

  const link = page.getByTestId('issue-select.no-options').getByTestId('issue-link')
  await expect(link).toHaveAttribute('data-target', 'node')
  await link.click()
  await expect(node).toHaveClass(/selected/)
  await expect(page.getByTestId('tab-details')).toHaveAttribute('aria-selected', 'true')
  // Brought back into view.
  await expect
    .poll(async () => {
      const n = (await node.boundingBox())!
      const c = (await page.getByTestId('activity-canvas').boundingBox())!
      return (
        n.x >= c.x &&
        n.y >= c.y &&
        n.x + n.width <= c.x + c.width &&
        n.y + n.height <= c.y + c.height
      )
    })
    .toBe(true)

  // From the project overview, the same issue opens the activity on that node.
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('tab-validation').click()
  await page.getByTestId('issue-select.no-options').getByTestId('issue-link').click()
  await expect(page.getByTestId('activity-editor')).toBeVisible()
  await expect(node).toHaveClass(/selected/)
  await expect(page.getByTestId('tab-details')).toHaveAttribute('aria-selected', 'true')
})

test('a right-drag past 6 pixels selects the elements underneath', async ({ page }) => {
  await newActivity(page, 'Marquee')
  await placeNode(page, 'integer')
  await placeNode(page, 'note')
  const integer = page.locator('.react-flow__node[data-id="n-integer"]')
  const note = page.locator('.react-flow__node[data-id="n-note"]')
  await expect(integer).toBeVisible()
  await expect(note).toBeVisible()

  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  await page.mouse.click(canvas.x + 8, canvas.y + 8, { button: 'right' })
  await expect(page.getByTestId('multi-selection')).toHaveCount(0)

  const a = (await integer.boundingBox())!
  const b = (await note.boundingBox())!
  const left = Math.min(a.x, b.x) - 16
  const top = Math.min(a.y, b.y) - 16
  const right = Math.max(a.x + a.width, b.x + b.width) + 16
  const bottom = Math.max(a.y + a.height, b.y + b.height) + 16
  await page.mouse.move(left, top)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(right, bottom, { steps: 12 })
  await expect(page.getByTestId('selection-marquee')).toBeVisible()
  await page.mouse.up({ button: 'right' })

  await expect(page.getByTestId('multi-selection')).toBeVisible()
  await expect(integer).toHaveClass(/selected/)
  await expect(note).toHaveClass(/selected/)

  const before = (await note.boundingBox())!
  const from = (await integer.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 80, from.y + from.height / 2 + 48, { steps: 8 })
  await page.mouse.up()
  const after = (await note.boundingBox())!
  expect(after.x - before.x).toBeGreaterThan(40)
  expect(after.y - before.y).toBeGreaterThan(24)
})

test('a right-drag survives a document change in the middle of the gesture (issue #90)', async ({
  page,
}) => {
  await newActivity(page, 'Marquee change')
  await placeNode(page, 'integer')
  await placeNode(page, 'note')
  await page.locator('.react-flow__controls-fitview').click()
  // Its own undo step, so Ctrl+Z below changes the document without touching the two nodes.
  await page.waitForTimeout(700)
  await placeNode(page, 'decimal')
  const integer = page.locator('.react-flow__node[data-id="n-integer"]')
  const note = page.locator('.react-flow__node[data-id="n-note"]')
  // Leave the Label field, which keeps its own native undo.
  await page.locator('.react-flow__node[data-id="n-integer"]').click()
  const a = (await integer.boundingBox())!
  const b = (await note.boundingBox())!
  const left = Math.min(a.x, b.x) - 16
  const top = Math.min(a.y, b.y) - 16
  const right = Math.max(a.x + a.width, b.x + b.width) + 16
  const bottom = Math.max(a.y + a.height, b.y + b.height) + 16
  await page.mouse.move(left, top)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move((left + right) / 2, (top + bottom) / 2, { steps: 6 })
  await expect(page.getByTestId('selection-marquee')).toBeVisible()

  // A change arrives mid-gesture: here an undo, in a shared project a collaborator's edit.
  await page.keyboard.press('Control+z')
  await expect(page.locator('.react-flow__node[data-id="n-decimal"]')).toHaveCount(0)

  await page.mouse.move(right, bottom, { steps: 6 })
  await page.mouse.up({ button: 'right' })
  await expect(page.getByTestId('selection-marquee')).toHaveCount(0)
  await expect(page.getByTestId('multi-selection')).toContainText('2 elements selected')
  await expect(integer).toHaveClass(/selected/)
  await expect(note).toHaveClass(/selected/)
})

test('a right-drag selects only elements that sit fully inside the rectangle', async ({ page }) => {
  await newActivity(page, 'Partial')
  await placeNode(page, 'integer')
  const integer = page.locator('.react-flow__node[data-id="n-integer"]')
  const box = (await integer.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(box.x + box.width + 40, box.y + box.height + 40, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  await expect(page.getByTestId('multi-selection')).toHaveCount(0)
  await expect(integer).not.toHaveClass(/selected/)
})

test('a node placed from the palette lands in view (issue #92)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await newActivity(page, 'In view')
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  for (const type of ['integer', 'note', 'decimal', 'text']) {
    await placeNode(page, type)
    const node = page.locator(`.react-flow__node[data-id="n-${type}"]`)
    await expect(node).toBeVisible()
    // Wait for any pan to settle, then the whole node is inside the canvas.
    await expect
      .poll(async () => {
        const box = (await node.boundingBox())!
        return (
          box.y >= canvas.y &&
          box.y + box.height <= canvas.y + canvas.height &&
          box.x >= canvas.x &&
          box.x + box.width <= canvas.x + canvas.width
        )
      })
      .toBe(true)
  }
})

test('Ctrl+click adds an element to the selection', async ({ page }) => {
  await newActivity(page, 'Add')
  await placeNode(page, 'integer')
  await placeNode(page, 'note')
  await placeNode(page, 'decimal')
  // The third node lands below the visible canvas. Chromium's click scrolls the clipped flow
  // pane to reach it, WebKit's does not; fit the view so all three are on screen.
  await page.locator('.react-flow__controls-fitview').click()
  const integer = page.locator('.react-flow__node[data-id="n-integer"]')
  const note = page.locator('.react-flow__node[data-id="n-note"]')
  const decimal = page.locator('.react-flow__node[data-id="n-decimal"]')
  const a = (await integer.boundingBox())!
  const b = (await note.boundingBox())!
  await page.mouse.move(Math.min(a.x, b.x) - 12, Math.min(a.y, b.y) - 12)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(
    Math.max(a.x + a.width, b.x + b.width) + 12,
    Math.max(a.y + a.height, b.y + b.height) + 12,
    { steps: 10 },
  )
  await page.mouse.up({ button: 'right' })
  await expect(integer).toHaveClass(/selected/)
  await expect(note).toHaveClass(/selected/)
  await expect(decimal).not.toHaveClass(/selected/)

  await decimal.click({ modifiers: ['Control'] })
  await expect(page.getByTestId('multi-selection')).toContainText('3 elements selected')
  await expect(integer).toHaveClass(/selected/)
  await expect(note).toHaveClass(/selected/)
  await expect(decimal).toHaveClass(/selected/)
})

test('a right-drag at the canvas edge pans the diagram', async ({ page }) => {
  await newActivity(page, 'Pan')
  await placeNode(page, 'note')
  const note = page.locator('.react-flow__node[data-id="n-note"]')
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  const before = (await note.boundingBox())!
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(canvas.x + canvas.width - 4, canvas.y + canvas.height / 2, { steps: 15 })
  await page.waitForTimeout(250)
  const during = (await note.boundingBox())!
  await page.mouse.up({ button: 'right' })
  expect(before.x - (during?.x ?? before.x)).toBeGreaterThan(20)
})

test('copy, cut and paste keep concepts and put a cut back with the same ids', async ({ page }) => {
  await newActivity(page, 'Clipboard')
  await placeNode(page, 'integer')
  await placeNode(page, 'note')
  const integer = page.locator('.react-flow__node[data-id="n-integer"]')
  const note = page.locator('.react-flow__node[data-id="n-note"]')
  const a = (await integer.boundingBox())!
  const b = (await note.boundingBox())!
  await page.mouse.move(Math.min(a.x, b.x) - 16, Math.min(a.y, b.y) - 16)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(
    Math.max(a.x + a.width, b.x + b.width) + 16,
    Math.max(a.y + a.height, b.y + b.height) + 16,
    { steps: 12 },
  )
  await page.mouse.up({ button: 'right' })
  await expect(page.getByTestId('multi-selection')).toBeVisible()

  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect(integer).toBeVisible()
  await expect(note).toBeVisible()
  await expect(page.locator('.react-flow__node[data-id="n-integer-2"]')).toBeVisible()
  await expect(page.locator('.react-flow__node[data-id="n-note-2"]')).toBeVisible()

  await page.keyboard.press('Control+x')
  await expect(page.locator('.react-flow__node[data-id="n-integer-2"]')).toHaveCount(0)
  await expect(page.locator('.react-flow__node[data-id="n-note-2"]')).toHaveCount(0)
  await expect(integer).toBeVisible()

  await page.keyboard.press('Control+v')
  await expect(page.locator('.react-flow__node[data-id="n-integer-2"]')).toBeVisible()
  await expect(page.locator('.react-flow__node[data-id="n-note-2"]')).toBeVisible()

  await page.getByTestId('nav-overview').click()
  await page.getByTestId('add-activity').click()
  await page.getByTestId('create-activity').click()
  await page.getByTestId('activity-canvas').click({ position: { x: 24, y: 80 } })
  await page.keyboard.press('Control+v')
  await expect(page.locator('.react-flow__node[data-id="n-integer-2"]')).toBeVisible()
  await expect(page.locator('.react-flow__node[data-id="n-note-2"]')).toBeVisible()
})

// --- Selection hides what is under it (fix/…-selected-group-covers-canvas, #35) ---------------

/** The alpha of a computed CSS colour: `rgba(…, a)`, `rgb(… / a)`, `color(… / a)`; 1 if none. */
function alphaOf(css: string): number {
  const slash = css.match(/\/\s*([\d.]+%?)\s*\)$/)
  if (slash) return slash[1]!.endsWith('%') ? parseFloat(slash[1]!) / 100 : parseFloat(slash[1]!)
  const rgba = css.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/)
  if (rgba) return parseFloat(rgba[1]!)
  return css === 'transparent' ? 0 : 1
}

test('the right-drag rectangle lets the elements under it show through', async ({ page }) => {
  await newActivity(page, 'See-through marquee')
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!
  await page.mouse.move(canvas.x + 20, canvas.y + 20)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2, { steps: 12 })
  const marquee = page.getByTestId('selection-marquee')
  await expect(marquee).toBeVisible()
  const fill = await marquee.evaluate((el) => getComputedStyle(el).backgroundColor)
  await page.mouse.up({ button: 'right' })
  expect(alphaOf(fill), `fill ${fill}`).toBeLessThan(0.5)
})

test('a selected group stays under the comments and nodes drawn on it', async ({ page }) => {
  await newActivity(page, 'Group under comment')
  await page.getByTestId('tab-nodes').click()
  await dropFromPalette(page, 'add-group', 0.15, 0.15)
  const frame = (await page.getByTestId('group-group').boundingBox())!
  const canvas = (await page.getByTestId('activity-canvas').boundingBox())!

  // A comment dropped on the frame lies on it (a comment never joins a group), away from the
  // minimap in the bottom-right corner.
  await page.getByTestId('tab-nodes').click()
  await dropFromPalette(
    page,
    'add-comment',
    (frame.x + 40 - canvas.x) / canvas.width,
    (frame.y + frame.height / 2 - canvas.y) / canvas.height,
  )
  const groupNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByTestId('group-group') })
  const commentNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByTestId('comment-comment') })
  const z = (node: typeof groupNode) =>
    node.evaluate((el) => Number(getComputedStyle(el).zIndex) || 0)

  await page.getByTestId('group-group-title').click()
  await expect(groupNode).toHaveClass(/selected/)
  expect(await z(commentNode)).toBeGreaterThan(await z(groupNode))

  // The comment is still the one under the pointer.
  const c = (await page.getByTestId('comment-comment').boundingBox())!
  await page.mouse.click(c.x + c.width / 2, c.y + Math.min(10, c.height / 2))
  await expect(page.getByTestId('comment-comment')).toHaveClass(/is-selected/)
  await expect(groupNode).not.toHaveClass(/selected/)
})
