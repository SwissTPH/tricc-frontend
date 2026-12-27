/**
 * The capability and output messages of tricc `lang/errors.json` (tricc branch
 * `feature/output-messages`, `@tricc/lang` 1.8.0), copied verbatim until that release is linked:
 * the editor's `@tricc/lang` is 1.3.0. The same text as tricc_oo's export, with the editor's fix
 * (feature/20261227-output-messages.md).
 *
 * TODO(@tricc/lang 1.8.0): once it is published, pin it in `packages/core/package.json`, read
 * these from `errors.json` `messages`, and delete this file and `fixtures/message_cases.json`.
 */
import { renderPending, type PendingMessage } from '../segments/pending-lang.js'

export const OUTPUT_MESSAGES = {
  E_OUTPUT_UNSUPPORTED: {
    severity: 'error',
    text: '{node} uses {construct}, which the {strategy} output cannot write ({statement}).',
    fix: {
      export:
        'Write it another way; if the project is not built for {strategy}, set active: false on {statement} in tricc.yaml capabilities.',
      editor: 'Write it another way, or untick {strategy} under Export to in the Outputs tab.',
    },
  },
  W_OUTPUT_LIMIT: {
    severity: 'warning',
    text: "{node} calls decision table '{table}' ({rows} rows): the {strategy} output writes it inline, over its limit of {limit} rows ({statement}).",
    fix: {
      export:
        'The form still works but grows with the table: split the table if the form gets too large.',
      editor:
        'The form still works but grows with the table: split the table in the Tables view if the form gets too large.',
    },
  },
  E_CAPABILITY_FILE: {
    severity: 'error',
    text: 'Capability statement {file}: {reason}.',
    fix: {
      export:
        'Copy the statement into the project folder again and update its entry in tricc.yaml capabilities (package, version, file, sha256), or remove the entry.',
      editor: 'Remove the statement in the Outputs tab and add it again.',
    },
  },
  E_CAPABILITY_EXTENDS: {
    severity: 'error',
    text: '{statement} extends {parent} {range}: {reason}.',
    fix: {
      export:
        'Add {parent} in a version within {range} to tricc.yaml capabilities, or use a version of {statement} written for the outputs of this TRICC.',
      editor:
        'Add {parent} in a version within {range} in the Outputs tab, or a version of {statement} written for the outputs the editor ships.',
    },
  },
  W_CAPABILITY_EXTENDS: {
    severity: 'warning',
    text: '{statement} extends {parent} {range}, which the project does not load: the built-in {parent}@{declared}, outside that range, is used instead.',
    fix: {
      export:
        'Check that {statement} still describes its output, then widen its extends range; or add {parent} in a version within {range} to tricc.yaml capabilities.',
      editor:
        'Check that {statement} still describes its output, or add {parent} in a version within {range} in the Outputs tab.',
    },
  },
  W_CAPABILITY_LANG: {
    severity: 'warning',
    text: '{statement} names operators and functions of @tricc/lang {range}; the @tricc/lang in use is {lang}.',
    fix: {
      export:
        'Update TRICC (pip install -U tricc-oo), or use a version of the statement written for @tricc/lang {lang}.',
      editor:
        'Update DrawTRICC, or add a version of the statement written for @tricc/lang {lang} in the Outputs tab.',
    },
  },
  E_OUTPUT_UNKNOWN: {
    severity: 'error',
    text: '{where}: {reason}.',
    fix: {
      export:
        'Mark output = true only on the named inputs and calculates of a block, and list in its outputs only their names.',
      editor: "List as the block's outputs only its named inputs and calculations.",
    },
  },
} as const satisfies Record<string, PendingMessage>

export type OutputMessageCode = keyof typeof OUTPUT_MESSAGES

/**
 * As tricc_oo `render_message`: `text`, then `fix.<surface>` (the editor's by default), each
 * `{placeholder}` replaced by its value.
 */
export function outputMessage(
  code: OutputMessageCode,
  values: Record<string, string | number> = {},
  surface: 'editor' | 'export' = 'editor',
): string {
  return renderPending(OUTPUT_MESSAGES[code], values, surface)
}
