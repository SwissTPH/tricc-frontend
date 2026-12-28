/**
 * The shared messages against tricc's `message_cases` (`@tricc/lang` `errors.json`, contract C15):
 * the editor renders every named message as tricc_oo does, on both surfaces.
 */
import { describe, expect, it } from 'vitest'
import { LANG_MESSAGES, MESSAGE_CASES, langMessage, type MessageCode } from './messages.js'

/** The codes the editor raises with the package's text (segments, dispatch, capabilities, outputs). */
const RAISED: MessageCode[] = [
  'E_SEGMENT_ENTRY',
  'E_SEGMENT_PROCESS',
  'E_SEGMENT_MIXED',
  'E_SEGMENT_PROCESS_FULL',
  'E_DISPATCH_TABLE_UNKNOWN',
  'E_DISPATCH_TARGET_UNKNOWN',
  'E_DISPATCH_TABLE_IN_EXPRESSION',
  'E_DISPATCH_HIT_POLICY',
  'E_DISPATCH_NO_MATCH',
  'E_DISPATCH_INPUT_UNBOUND',
  'E_DISPATCH_KIND',
  'E_DISPATCH_ARGS',
  'E_OUTPUT_UNSUPPORTED',
  'W_OUTPUT_LIMIT',
  'E_CAPABILITY_FILE',
  'E_CAPABILITY_EXTENDS',
  'W_CAPABILITY_EXTENDS',
  'W_CAPABILITY_LANG',
]

describe('@tricc/lang messages: tricc message_cases (C15)', () => {
  it('every message has cases, and the codes the editor raises have both surfaces', () => {
    expect(new Set(MESSAGE_CASES.map((c) => c.code))).toEqual(new Set(Object.keys(LANG_MESSAGES)))
    for (const code of RAISED)
      expect(new Set(MESSAGE_CASES.filter((c) => c.code === code).map((c) => c.surface))).toEqual(
        new Set(['export', 'editor']),
      )
  })
  it('W_DISPATCH_FIRST is gone (dispatch inlines every target, @tricc/lang 1.7.0)', () => {
    expect('W_DISPATCH_FIRST' in LANG_MESSAGES).toBe(false)
  })
  it.each(MESSAGE_CASES.map((c, i) => [`${c.code} ${c.surface} ${i}`, c] as const))(
    '%s',
    (_n, c) => {
      expect(langMessage(c.code, c.values, c.surface, c.hints)).toBe(c.rendered)
    },
  )
})
