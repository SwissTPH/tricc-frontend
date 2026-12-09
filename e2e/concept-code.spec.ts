import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

/**
 * Change code… (feature/20261209-concept-code-change-and-aliases.md): a code used by a question,
 * a condition and a table input is changed, one place keeps the old code (a split), then Undo
 * reverts the whole change.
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

const DD = 'https://tricc.org/CodeSystem/codes'

const FILES: Record<string, string> = {
  'tricc.yaml': [
    'title: Codes',
    'id: codes',
    'input_strategy: YamlStrategy',
    'parameters:',
    '  languages:',
    '    default: en',
    '    available:',
    '    - en',
    'terminology:',
    '- terminology/codes.codesystem.json',
    `default_code_system: ${DD}`,
    'decision_tables:',
    '- tables/dose.yaml',
    'interventions:',
    '- id: visit',
    '  title: Visit',
    '  activity:',
    '  - activities/triage.activity.yaml',
    '  start:',
    '    on: demand',
    '',
  ].join('\n'),
  'terminology/codes.codesystem.json': JSON.stringify({
    resourceType: 'CodeSystem',
    id: 'codes',
    url: DD,
    status: 'draft',
    content: 'complete',
    concept: [{ code: 'weight', display: 'Weight' }],
  }),
  'tables/dose.yaml': [
    'id: dose',
    'hit_policy: first',
    'inputs:',
    '  - name: w',
    '    concept: weight',
    '    type: decimal',
    'outputs:',
    '  - name: dose',
    '    type: decimal',
    'rules:',
    '  - [">= 3", "10"]',
    '',
  ].join('\n'),
  'activities/triage.activity.yaml': [
    'id: triage',
    'title: Triage',
    'nodes:',
    '  - id: s',
    '    type: activity_start',
    '    name: triage',
    '  - id: w',
    '    type: decimal',
    '    name: weight',
    '  - id: big',
    '    type: note',
    '    name: big',
    `    relevance: '"weight" > 10'`,
    'edges:',
    '  - id: e1',
    '    source: s',
    '    target: w',
    '  - id: e2',
    '    source: w',
    '    target: big',
    '',
  ].join('\n'),
}

test('a code is split off from a question and a condition, then undone', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'tricc-concept-code-'))
  for (const [rel, content] of Object.entries(FILES)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), content)
  }
  try {
    await page.getByTestId('import-files').setInputFiles(dir)
    await expect(page.getByTestId('project-overview')).toBeVisible()
    await page.getByTestId('tab-dictionary').click()
    await page.getByTestId('concept-row-weight').click()
    await page.getByTestId('concept-change-code').click()

    const dialog = page.getByTestId('change-code-dialog')
    await expect(dialog).toBeVisible()
    const question = dialog.getByTestId('change-code-ref-node:triage/w')
    const condition = dialog.getByTestId('change-code-ref-cql:triage/big///relevance@0')
    const table = dialog.getByTestId('change-code-ref-table:dose/w')
    await expect(question).toBeChecked()
    await expect(condition).toBeChecked()
    await expect(table).toBeChecked()

    await dialog.getByTestId('change-code-to').fill('weight_kg')
    await expect(dialog.getByTestId('change-code-apply')).toHaveText('Rename')
    // The table input keeps the old code: a split.
    await table.uncheck()
    await expect(dialog.getByTestId('change-code-apply')).toHaveText('Split')
    await dialog.getByTestId('change-code-apply').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('concept-dialog')).toHaveCount(0)

    await expect(page.getByTestId('concept-row-weight_kg')).toBeVisible()
    await expect(page.getByTestId('concept-row-weight')).toBeVisible()

    // The new code took the question and the condition; the old one kept the table.
    await page.getByTestId('concept-row-weight_kg').click()
    await page.getByTestId('concept-change-code').click()
    await expect(dialog.getByTestId('change-code-ref-node:triage/w')).toBeVisible()
    await expect(dialog.getByTestId('change-code-ref-cql:triage/big///relevance@0')).toBeVisible()
    await expect(dialog.getByTestId('change-code-ref-table:dose/w')).toHaveCount(0)
    await dialog.getByTestId('change-code-cancel').click()
    await page.getByTestId('concept-dialog-cancel').click()

    await page.getByTestId('concept-row-weight').click()
    await page.getByTestId('concept-change-code').click()
    await expect(dialog.getByTestId('change-code-ref-table:dose/w')).toBeVisible()
    await expect(dialog.getByTestId('change-code-ref-node:triage/w')).toHaveCount(0)
    await dialog.getByTestId('change-code-cancel').click()
    await page.getByTestId('concept-dialog-cancel').click()

    // One Undo reverts the whole change.
    await page.getByTestId('undo').click()
    await expect(page.getByTestId('concept-row-weight_kg')).toHaveCount(0)
    await page.getByTestId('concept-row-weight').click()
    await page.getByTestId('concept-change-code').click()
    await expect(dialog.getByTestId('change-code-ref-node:triage/w')).toBeVisible()
    await expect(dialog.getByTestId('change-code-ref-table:dose/w')).toBeVisible()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
