import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'

/**
 * Renaming (or replacing) an input column of a dispatch table that a segment already calls with
 * its inputs bound. The segment's `inputs` are keyed by input name (contract C11), so after the
 * rename the binding should follow the column, or at least the stale key should be shown as an
 * error (E_CALL_ARG_UNKNOWN) in the segment row and in the validation panel. tricc_oo refuses a
 * stale key at export.
 *
 * Seen on dt-test (Global ALMANACH, intervention `yi`): a segment with
 * `inputs: { output: Output(), HasPatientRecord: HasCapability('patient') }` calling
 * `segment_dispatch`, whose only input is `HasPatientRecord`.
 */

test.skip(({ browserName }) => browserName !== 'chromium', 'Chrome / Edge only')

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

const IV = 'intervention'
const ROW = `segment-${IV}-0`

/** The files of a zip archive (stored or deflated), read from its central directory. */
function unzip(buf: Buffer): Record<string, string> {
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('not a zip archive')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out: Record<string, string> = {}
  for (let n = 0; n < count; n++) {
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    out[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** Export the project and return its archive's files. */
async function exportFiles(page: Page): Promise<Record<string, string>> {
  await closeEditor(page)
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  })
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-archive').click(),
  ])
  const path = await download.path()
  if (!path) throw new Error('download produced no file')
  return unzip(readFileSync(path))
}

function fileEnding(files: Record<string, string>, suffix: string): string {
  const name = Object.keys(files).find((f) => f === suffix || f.endsWith(`/${suffix}`))
  if (!name) throw new Error(`no ${suffix} in the archive: ${Object.keys(files).join(', ')}`)
  return files[name]!
}

/** The `inputs:` block of the (only) dispatch segment in tricc.yaml, as text. */
function segmentInputs(triccYaml: string): string {
  const lines = triccYaml.split('\n')
  const at = lines.findIndex((l) => /^\s*(- )?dispatch: segment_dispatch\s*$/.test(l))
  if (at < 0) return '(no dispatch segment)'
  // The entry runs from its `- ` line to the next line at that indent or less.
  let start = at
  while (start > 0 && !/^\s*- /.test(lines[start]!)) start--
  const indent = lines[start]!.search(/\S/)
  let end = start + 1
  while (end < lines.length && lines[end]!.trim() !== '' && lines[end]!.search(/\S/) > indent) end++
  return lines.slice(start, end).join('\n')
}

/** Record a fact both in the report (annotation) and on stdout. */
function record(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value })
  console.log(`--- [${test.info().title}] ${label}:\n${value}`)
}

async function openSegments(page: Page): Promise<void> {
  if ((await page.getByTestId(`intervention-settings-${IV}`).count()) === 0) {
    await page.getByTestId(`configure-intervention-${IV}`).click()
  }
  await page.getByTestId(`iv-tab-segments-${IV}`).click()
}

async function closeEditor(page: Page): Promise<void> {
  if ((await page.getByTestId(`intervention-settings-${IV}`).count()) === 0) return
  await page.getByTestId(`intervention-settings-${IV}-close`).click()
  await expect(page.getByTestId(`intervention-settings-${IV}`)).toHaveCount(0)
}

/** A project with an intervention running one registration segment through a new dispatch table. */
async function projectWithDispatchSegment(page: Page): Promise<void> {
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill('Dispatch rename')
  await page.getByTestId('create-project').click()
  await page.getByTestId('add-intervention').click()
  await openSegments(page)
  await page.getByTestId(`add-process-to-${IV}`).click()
  await page.getByTestId(`segment-process-${IV}-new`).selectOption('registration')
  await page.getByTestId(`segment-kind-${IV}-new`).selectOption('dispatch')
  await page.getByTestId(`segment-dispatch-${IV}-new`).selectOption({
    label: 'New dispatch table…',
  })
  await expect(page.getByTestId(`segment-row-${IV}-new`)).toHaveCount(0)
  await expect(page.getByTestId(`segment-dispatch-${IV}-0`)).toHaveValue('segment_dispatch')
  // The seeded binding is shown on the row.
  await expect(page.getByTestId(`${ROW}-input-outputStrategy`)).toBeVisible()
  // (shown as readable CQL: OutputStrategy() reads "output strategy being built")
  await expect(page.getByTestId(`${ROW}-binding-outputStrategy-display`)).toContainText(
    'output strategy',
  )
}

/** Open segment_dispatch in the Tables view (through the row's Edit table). */
async function openTable(page: Page): Promise<void> {
  await openSegments(page)
  await page.getByTestId(`${ROW}-edit-table`).click()
  await closeEditor(page)
  if ((await page.getByTestId('table-editor').count()) === 0) {
    await page.getByTestId('tab-logic').click()
    await page.getByTestId('nav-logic-tables').click()
    await page.getByTestId('table-row-segment_dispatch').click()
  }
  await expect(page.getByTestId('table-id')).toHaveValue('segment_dispatch')
  await expect(page.getByTestId('table-input-0-name')).toHaveValue('outputStrategy')
}

/** What the segment row shows: its dispatch detail text, its input fields, its marks. */
async function observeRow(page: Page, when: string): Promise<string> {
  await page.getByTestId('nav-overview').click()
  await openSegments(page)
  const detail = page.getByTestId(`${ROW}-table`)
  await expect(detail).toBeVisible()
  const inputFields = await page
    .locator(`[data-testid^="${ROW}-input-"]`)
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  const rowInvalid = await page.getByTestId(`segment-row-${IV}-0`).getAttribute('aria-invalid')
  const messages = await page.getByTestId(`segment-messages-${IV}-0`).count()
  const text = (await page.getByTestId(`segment-dispatch-detail-${IV}-0`).innerText()).trim()
  record(
    `(b) segment row ${when}`,
    `input fields: ${JSON.stringify(inputFields)}\nrow aria-invalid: ${rowInvalid}\n` +
      `preview messages row: ${messages}\ndetail text:\n${text}`,
  )
  return text
}

/** The validation panel's issues, and whether E_CALL_ARG_UNKNOWN is among them. */
async function observeValidation(page: Page, when: string): Promise<boolean> {
  await closeEditor(page)
  await page.getByTestId('nav-overview').click()
  await page.getByTestId('tab-validation').click()
  await expect(page.getByTestId('validation-summary')).toBeVisible()
  const counts = await page.getByTestId('validation-counts').innerText()
  const issues = await page
    .locator('[data-testid^="issue-"]')
    .evaluateAll((els) =>
      els
        .filter((e) => e.tagName === 'LI')
        .map((e) => `${e.getAttribute('data-testid')}: ${e.textContent}`),
    )
  record(`(c) validation ${when}`, `${counts}\n${issues.join('\n') || '(no issues listed)'}`)
  return issues.some((i) => i.startsWith('issue-E_CALL_ARG_UNKNOWN'))
}

/** Expected-correct checks once the column is renamed / replaced (soft: every check reported). */
async function checkAfterChange(page: Page, when: string, staleKey: string): Promise<void> {
  const files = await exportFiles(page)
  const inputs = segmentInputs(fileEnding(files, 'tricc.yaml'))
  record(`(a) tricc.yaml segment ${when}`, inputs)
  record(`(a) tables/segment_dispatch.yaml ${when}`, fileEnding(files, 'segment_dispatch.yaml'))
  const stale = new RegExp(`^\\s+${staleKey}:`, 'm').test(inputs)
  record(`(a) stale '${staleKey}' key in tricc.yaml ${when}`, String(stale))

  const rowText = await observeRow(page, when)
  const flagged = await observeValidation(page, when)

  // The correct behaviour: no binding left for a column the table no longer has…
  expect.soft(stale, `tricc.yaml keeps a binding for the gone input '${staleKey}'`).toBe(false)
  if (stale) {
    // …or, failing that, the stale binding is visible on the row and as an export error.
    expect
      .soft(rowText, `the segment row does not show the stale binding '${staleKey}'`)
      .toContain(staleKey)
    expect.soft(flagged, 'the validation panel lists no E_CALL_ARG_UNKNOWN').toBe(true)
  }
}

test('renaming a bound dispatch input carries its binding along', async ({ page }) => {
  await projectWithDispatchSegment(page)
  record(
    '(a) tricc.yaml segment before',
    segmentInputs(fileEnding(await exportFiles(page), 'tricc.yaml')),
  )

  await openTable(page)
  await page.getByTestId('table-input-0-name').fill('HasPatientRecord')
  await page.getByTestId('table-input-0-name').press('Enter')
  await page.getByTestId('table-input-0-type').selectOption('boolean')
  await expect(page.getByTestId('table-input-0-name')).toHaveValue('HasPatientRecord')

  await checkAfterChange(page, 'after rename', 'outputStrategy')

  // The dt-test shape: the user then binds the renamed column on the segment row.
  await openSegments(page)
  const field = page.getByTestId(`${ROW}-binding-HasPatientRecord`)
  if ((await page.getByTestId(`${ROW}-binding-HasPatientRecord-edit`).count()) > 0)
    await page.getByTestId(`${ROW}-binding-HasPatientRecord-edit`).click()
  await field.fill("HasCapability('patient')")
  await page.getByTestId(`${ROW}-binding-HasPatientRecord-done`).click()
  await closeEditor(page)

  await checkAfterChange(page, 'after binding HasPatientRecord', 'outputStrategy')
})

test('replacing a bound dispatch input (delete + add) drops its binding', async ({ page }) => {
  await projectWithDispatchSegment(page)

  await openTable(page)
  await page.getByTestId('table-add-input').click()
  await expect(page.getByTestId('table-input-1-name')).toBeVisible()
  await page.getByTestId('table-input-0-remove').click()
  await expect(page.getByTestId('table-input-1')).toHaveCount(0)
  await page.getByTestId('table-input-0-name').fill('HasPatientRecord')
  await page.getByTestId('table-input-0-name').press('Enter')
  await page.getByTestId('table-input-0-type').selectOption('boolean')
  await expect(page.getByTestId('table-input-0-name')).toHaveValue('HasPatientRecord')

  await checkAfterChange(page, 'after delete + add', 'outputStrategy')
})
