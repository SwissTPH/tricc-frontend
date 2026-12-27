/**
 * The copied capability and output messages against tricc's `message_cases`
 * (`fixtures/message_cases.json`, copied from tricc `feature/output-messages`): switching to
 * `@tricc/lang` 1.8.0 changes nothing visible.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTPUT_MESSAGES, outputMessage, type OutputMessageCode } from './pending-messages.js'

const { message_cases } = JSON.parse(
  readFileSync(new URL('./fixtures/message_cases.json', import.meta.url), 'utf8'),
) as {
  message_cases: {
    code: OutputMessageCode
    surface: 'editor' | 'export'
    values: Record<string, string | number>
    rendered: string
  }[]
}

describe('capability and output messages: tricc message_cases', () => {
  it('has a message for every code the cases name, and cases for both surfaces', () => {
    expect(new Set(message_cases.map((c) => c.code))).toEqual(new Set(Object.keys(OUTPUT_MESSAGES)))
    for (const code of Object.keys(OUTPUT_MESSAGES))
      expect(new Set(message_cases.filter((c) => c.code === code).map((c) => c.surface))).toEqual(
        new Set(['export', 'editor']),
      )
  })
  it.each(message_cases.map((c, i) => [`${c.code} ${c.surface} ${i}`, c] as const))(
    '%s',
    (_n, c) => {
      expect(outputMessage(c.code, c.values, c.surface)).toBe(c.rendered)
    },
  )
})
