/**
 * Test data tricc publishes on npm (fix/20261204-fixture-sync-check.md): `@tricc/test-data` and
 * the `@tricc/capabilities-*` statements, devDependencies pinned exactly. Not compiled into
 * `dist/` (`tsconfig.json` excludes `__fixtures__`).
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)

/** A path inside `@tricc/test-data`, e.g. `data/projects/calculate_functions`. */
export function triccTestData(file: string): string {
  return path.join(path.dirname(require.resolve('@tricc/test-data/package.json')), file)
}

/** A JSON file of `@tricc/test-data`, read fresh (callers may change it). */
export function triccTestJson<T = unknown>(file: string): T {
  return JSON.parse(fs.readFileSync(triccTestData(file), 'utf8')) as T
}

/** The statements tricc publishes that the tests read (literal specifiers, so knip sees them). */
const STATEMENTS = {
  xlsform: () => require.resolve('@tricc/capabilities-xlsform/statement.json'),
  'xlsform-cdss': () => require.resolve('@tricc/capabilities-xlsform-cdss/statement.json'),
  'xlsform-cht': () => require.resolve('@tricc/capabilities-xlsform-cht/statement.json'),
  fhir: () => require.resolve('@tricc/capabilities-fhir/statement.json'),
}

/** The statement of `@tricc/capabilities-<name>`, read fresh. */
export function triccStatement<T = unknown>(name: string): T {
  const file = STATEMENTS[name as keyof typeof STATEMENTS]
  if (!file) throw new Error(`no devDependency @tricc/capabilities-${name}`)
  return JSON.parse(fs.readFileSync(file(), 'utf8')) as T
}

/** An in-house statement (`@acme/capabilities-fhir-strict`) from tricc's `capabilities` project. */
export function fhirStrictStatement<T = unknown>(): T {
  return triccTestJson<T>(
    'data/projects/capabilities/capabilities/@acme/capabilities-fhir-strict@1.0.0.json',
  )
}
