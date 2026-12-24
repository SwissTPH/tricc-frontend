/**
 * What SwissTPH/tricc#207 adds to the shared packages, kept here until it is published
 * (feature/20261224-segments-and-dispatch.md §1–§2): the process numbers (tricc_oo
 * `PROCESS_ORDER`), the segment and dispatch codes with their messages (tricc_oo
 * `lang/errors.json`, rendered with `fix.editor`), and the `runtime_segment_dispatch` feature of
 * the capability statements.
 *
 * TODO(tricc#207): once tricc#207 is released, take these from the packages and delete this file:
 * - `@tricc/lang` > 1.3.0 (the first release with the `E_SEGMENT_*` / `E_DISPATCH_*` messages and
 *   the process list): the messages from `errors.json` `messages`, the process list from it too;
 * - `@tricc/capabilities-fhir` > 1.1.0 (and `@tricc/capabilities-opensrp`, which extends it): the
 *   `runtime_segment_dispatch` feature in the statement's `features`.
 * Pin both at the exact released versions in `packages/core/package.json`, as for 1.3.0 / 1.1.0.
 */
import { CPG_PROCESSES } from '../format/schema/project.js'

/**
 * The number of each CPG process, in tens, in CPG order: triage 10, emergency-care 20,
 * registration 30… The same map as tricc_oo `PROCESS_ORDER` (`visitors/utils.py`).
 */
export const PROCESS_ORDER: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(CPG_PROCESSES.map((name, i) => [name, (i + 1) * 10])),
)

/** The capability statement feature that lets an output choose a segment at run time (§2.2). */
export const RUNTIME_SEGMENT_DISPATCH = 'runtime_segment_dispatch'

/** The statements that declare `runtime_segment_dispatch` once tricc#207 is published: FHIR, and OpenSRP through `extends`. */
export const RUNTIME_SEGMENT_DISPATCH_OUTPUTS: readonly string[] = ['fhir', 'opensrp']

export const SEGMENT_CODES = [
  'E_SEGMENT_PROCESS',
  'E_SEGMENT_MIXED',
  'E_SEGMENT_ENTRY',
  'E_SEGMENT_PROCESS_FULL',
  'E_DISPATCH_TABLE_UNKNOWN',
  'E_DISPATCH_TARGET_UNKNOWN',
  'E_DISPATCH_TABLE_IN_EXPRESSION',
  'E_DISPATCH_HIT_POLICY',
  'E_DISPATCH_KIND',
  'E_DISPATCH_ARGS',
  'W_DISPATCH_FIRST',
  'W_DISPATCH_PROVIDES',
] as const
export type SegmentCode = (typeof SEGMENT_CODES)[number]

interface PendingMessage {
  severity: 'error' | 'warning' | 'info'
  text: string
  fix: { export: string; editor: string }
}

/** In the shape of `errors.json` `messages`: `text`, then `fix.<surface>`, `{placeholders}`. */
export const PENDING_MESSAGES: Record<SegmentCode, PendingMessage> = {
  E_SEGMENT_PROCESS: {
    severity: 'error',
    text: '{where} has no process: {reason}.',
    fix: {
      export:
        'Give the segment entry a process, or give the activity exactly one process label (labels: [registration]).',
      editor:
        'Choose the process on the segment row, or give the activity exactly one CPG process label.',
    },
  },
  E_SEGMENT_MIXED: {
    severity: 'error',
    text: "Intervention '{intervention}' lists its segments and also the page '{activity}', which starts with a process start: a segment is either listed or drawn, not both.",
    fix: {
      export:
        "Move '{activity}' to a segments entry (its root becomes activity_start), or take it off the activity list.",
      editor:
        "Clear the process labels of '{activity}' to make it an ordinary activity (it gets a segment row), or take it off the intervention.",
    },
  },
  E_SEGMENT_ENTRY: {
    severity: 'error',
    text: "Segment {number} of intervention '{intervention}': {reason}.",
    fix: {
      export:
        'An entry has process, then activity or dispatch with inputs, and optionally args; a conditional segment is a dispatch.',
      editor:
        'Pick an activity or a dispatch table on the row; a conditional segment is a dispatch.',
    },
  },
  E_SEGMENT_PROCESS_FULL: {
    severity: 'error',
    text: "Intervention '{intervention}' has {count} segments of the process '{process}': at most nine fit in its numbers ({first}–{last}).",
    fix: {
      export: 'Merge some of these activities into one, or move them to another process.',
      editor: 'Merge some of these activities into one, or move rows to another process.',
    },
  },
  E_DISPATCH_TABLE_UNKNOWN: {
    severity: 'error',
    text: "{where} dispatches with the table '{table}', which the project does not have.",
    fix: {
      export: 'Add tables/{table}.yaml with an activity output, or fix the name.',
      editor: 'Pick a table with an activity output, or create it in the Tables view.',
    },
  },
  E_DISPATCH_TARGET_UNKNOWN: {
    severity: 'error',
    text: "Row {row} of the dispatch table '{table}' calls '{target}', which is not an activity, block or segment of the project.",
    fix: {
      export: 'Fix the id in the activity column, or write null to call nothing.',
      editor: 'Pick an activity in the cell, or write null to call nothing.',
    },
  },
  E_DISPATCH_TABLE_IN_EXPRESSION: {
    severity: 'error',
    text: "{call}: '{table}' is a dispatch table (it has an activity output); only a dispatch can use it.",
    fix: {
      export: 'Use it from a segments entry or a dispatch node, or give the table another output.',
      editor: 'Use it from a segment row (dispatch), or call another table here.',
    },
  },
  E_DISPATCH_HIT_POLICY: {
    severity: 'error',
    text: "The dispatch table '{table}' has the hit policy '{policy}': a dispatch picks one target, so it is unique or first.",
    fix: {
      export:
        'Set hit_policy: unique (rows exclude each other) or first (the first row that matches).',
      editor: 'Set the hit policy to Unique or First.',
    },
  },
  E_DISPATCH_KIND: {
    severity: 'error',
    text: "The dispatch table '{table}': {reason}.",
    fix: {
      export: 'runtime_abstract names an abstract block, and every target is a block of that kind.',
      editor: 'runtime_abstract names an abstract block, and every target is a block of that kind.',
    },
  },
  E_DISPATCH_ARGS: {
    severity: 'error',
    text: "The dispatch table '{table}': {reason}.",
    fix: {
      export:
        'Give only arguments the target declares; args.* columns need runtime_abstract: null.',
      editor: 'Give only arguments the target declares; args.* columns need no runtime_abstract.',
    },
  },
  W_DISPATCH_FIRST: {
    severity: 'warning',
    text: "Output '{output}': the dispatch '{table}' of intervention '{intervention}' still has several rows, and the output cannot choose at run time ({feature}); the first row left is used.",
    fix: {
      export:
        'Bind the inputs to export settings only, or build for an output that chooses at run time.',
      editor:
        'Bind the inputs to export settings only, or build for an output that chooses at run time.',
    },
  },
  W_DISPATCH_PROVIDES: {
    severity: 'warning',
    text: "The targets of the dispatch '{table}' do not produce the same concepts: {detail}.",
    fix: {
      export: 'A later node reading one of them fails the export when another target is chosen.',
      editor: 'A later node reading one of them fails the export when another target is chosen.',
    },
  },
}

/** `text`, then `fix.editor`, one space between, each `{placeholder}` replaced by its value. */
export function pendingMessage(
  code: SegmentCode,
  values: Record<string, string | number> = {},
): string {
  const m = PENDING_MESSAGES[code]
  return `${m.text} ${m.fix.editor}`.replace(/\{(\w+)\}/g, (all, key: string) =>
    key in values ? String(values[key]) : all,
  )
}
