import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fromHtml, docFromJson, fromMarkdown } from './parse.js'
import { toMarkdown, toPlain } from './render.js'
import type { PmDoc } from './schema.js'
import { triccTestData } from '../__fixtures__/tricc-test-data.js'

/**
 * The fixtures shared with `tricc_oo` (`tests/text/fixtures/*.json`, read from
 * `@tricc/test-data`): the same input gives the same document, plain text and Markdown on both
 * sides. Python is the source of truth; regenerate there, publish, bump the version here.
 */
interface Fixture {
  name: string
  input: { html?: string; markdown?: string; json?: unknown }
  doc: PmDoc
  plain: string
  markdown: string
  xhtml?: string
}

/** tricc_oo's fixtures come from `@tricc/test-data`; `fixtures-frontend/` holds ours. */
function load(dir: string): Fixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture)
}
const shared = load(triccTestData('text/fixtures'))
const own = load(fileURLToPath(new URL('./fixtures-frontend/', import.meta.url)))

function read(input: Fixture['input']): PmDoc {
  if (input.html !== undefined) return fromHtml(input.html)
  if (input.markdown !== undefined) return fromMarkdown(input.markdown)
  return docFromJson(input.json)
}

/** As tricc_oo's test does: plain text shows data as `…`, Markdown as `${name}`. */
function cases(title: string, fixtures: Fixture[]) {
  describe(title, () => {
    it('has fixtures', () => expect(fixtures.length).toBeGreaterThan(0))
    for (const fixture of fixtures) {
      describe(fixture.name, () => {
        it('reads the same document', () => expect(read(fixture.input)).toEqual(fixture.doc))
        it('is in canonical form', () => expect(docFromJson(fixture.doc)).toEqual(fixture.doc))
        it('renders the same plain text', () =>
          expect(toPlain(fixture.doc, () => '…')).toBe(fixture.plain))
        it('renders the same Markdown', () =>
          expect(toMarkdown(fixture.doc)).toBe(fixture.markdown))
      })
    }
  })
}

cases('display text matches tricc_oo (shared fixtures)', shared)
cases('display text matches tricc_oo (frontend fixtures)', own)
