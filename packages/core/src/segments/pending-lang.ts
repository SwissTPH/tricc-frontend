/**
 * What SwissTPH/tricc#207 adds to the shared packages, kept here until it is published
 * (feature/20261224-segments-and-dispatch.md §1–§2): the process numbers (tricc_oo
 * `PROCESS_ORDER`, custom processes), the segment and dispatch messages (tricc_oo
 * `lang/errors.json`, copied verbatim: contract C15), and the `runtime_segment_dispatch` feature
 * of the capability statements.
 *
 * TODO(tricc#207): once tricc#207 is released, take these from the packages and delete this file:
 * - `@tricc/lang` 1.4.0 (the first release with the `E_SEGMENT_*` / `E_DISPATCH_*` messages and
 *   the process list): the messages from `errors.json` `messages`, the process list from it too;
 * - `@tricc/capabilities-fhir` 1.2.0 (and `@tricc/capabilities-opensrp`, which extends it): the
 *   `runtime_segment_dispatch` feature in the statement's `features`.
 *   `@tricc/lang` 1.4.0's `statement.schema.json` also lists the feature: drop it from
 *   `FEATURES` (capabilities/statement.ts) then.
 * Pin both at the exact released versions in `packages/core/package.json`, as for 1.3.0 / 1.1.0.
 */
import { CPG_PROCESSES } from '../format/schema/project.js'

/**
 * The number of each CPG process, in hundreds, in CPG order: triage 100, emergency-care 200,
 * registration 300… The same map as tricc_oo `PROCESS_ORDER` (`visitors/utils.py`, contract C2).
 */
export const PROCESS_ORDER: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(CPG_PROCESSES.map((name, i) => [name, (i + 1) * 100])),
)

/** The root of the process chain: never a segment's process, nor a custom process (C2). */
export const MAIN_PROCESS = 'main'
/** The step between two custom processes after the same CPG process (or before triage). */
export const CUSTOM_PROCESS_STEP = 10
/** Custom processes after one CPG process (or without `after`), at most. */
export const MAX_CUSTOM_PROCESSES = 9

/** The capability statement feature that lets an output choose a segment at run time (§2.2). */
export const RUNTIME_SEGMENT_DISPATCH = 'runtime_segment_dispatch'

/** The statements that declare `runtime_segment_dispatch` once tricc#207 is published: FHIR, and OpenSRP through `extends`. */
export const RUNTIME_SEGMENT_DISPATCH_OUTPUTS: readonly string[] = ['fhir', 'opensrp']

interface PendingMessage {
  severity: 'error' | 'warning' | 'info'
  text: string
  fix: { export: string; editor: string }
}

/**
 * tricc_oo `lang/errors.json` `messages` for the codes `@tricc/lang` 1.3.0 does not have, copied
 * verbatim (contract C15): switching to `@tricc/lang` 1.4.0 changes nothing visible.
 */
export const PENDING_MESSAGES = {
  E_SEGMENT_ENTRY: {
    severity: 'error',
    text: '{where}: {reason}.',
    fix: {
      export:
        'A segments: entry in tricc.yaml has process, then activity or dispatch with inputs, and optionally args; a segment that runs only under a condition is a dispatch (a null target, or on_no_match: skip).',
      editor:
        'Pick an activity or a dispatch table in the segment row; a row has nothing else to set.',
    },
  },
  E_SEGMENT_PROCESS: {
    severity: 'error',
    text: '{where}: {reason}.',
    fix: {
      export:
        "Write the entry's process in tricc.yaml (a CPG process, or a custom process declared under processes:, numbered after the CPG process its after: names), or give the activity exactly one process label (a process name in its labels).",
      editor:
        "Choose the row's process (a CPG process or one of the project's custom processes), or keep one process chip on the activity.",
    },
  },
  E_SEGMENT_MIXED: {
    severity: 'error',
    text: "Intervention '{intervention}' lists its segments and also '{activity}', a page rooted by start.",
    fix: {
      export:
        'List that page as a segment entry (segments:) in tricc.yaml, or make its root activity_start.',
      editor:
        'Add a segment row for it, or clear its process labels to make it an ordinary activity.',
    },
  },
  E_SEGMENT_PROCESS_FULL: {
    severity: 'error',
    text: "Intervention '{intervention}' has more than nine segments of {process}: the numbers {first} to {last} are used up.",
    fix: {
      export:
        'Merge segments of that process in tricc.yaml: one activity may call several others with Go to.',
      editor:
        'Merge segment rows of that process: one activity may call several others with Go to.',
    },
  },
  E_DISPATCH_TABLE_UNKNOWN: {
    severity: 'error',
    text: "{where}: dispatch '{table}' names no dispatch table of the project (dispatch tables: {known}).",
    fix: {
      export:
        'Add tables/{table}.yaml with an output of type activity and list it in tricc.yaml decision_tables.',
      editor:
        'Pick a table for the dispatch, or create one with an output of type activity in the Tables view.',
    },
  },
  E_DISPATCH_TARGET_UNKNOWN: {
    severity: 'error',
    text: "{where}: row {row} of table '{table}' calls '{target}', which is no activity, block or segment of the project.",
    fix: {
      export:
        'Correct the id in tables/{table}.yaml, write null to call nothing, or add the activity to the project.',
      editor: "Pick the row's target in the list of activities, or choose nothing.",
    },
  },
  E_DISPATCH_TABLE_IN_EXPRESSION: {
    severity: 'error',
    text: "{call}: table '{table}' is a dispatch table (an output of type activity); only a dispatch can use it.",
    fix: {
      export:
        "Use it in an intervention's segments: (dispatch: {table}) in tricc.yaml, or call another table with DMN().",
      editor:
        "Use it in a dispatch row of an intervention's Segments, or call another table with DMN().",
    },
  },
  E_DISPATCH_HIT_POLICY: {
    severity: 'error',
    text: "Table '{table}' is a dispatch table: it chooses one target, so its hit policy is unique or first, not {policy}.",
    fix: {
      export: 'Set hit_policy: unique (rows that cannot overlap) or first in tables/{table}.yaml.',
      editor: "Choose unique or first as the table's hit policy.",
    },
  },
  E_DISPATCH_NO_MATCH: {
    severity: 'error',
    text: "{where}: no row of table '{table}' is left for the output {output}.",
    fix: {
      export:
        'Add a row for that output (a last row with - in every input), or set on_no_match: skip in tables/{table}.yaml to drop the segment.',
      editor:
        'Add a row for that output (a last row with - in every input), or set the table to skip when no row matches.',
    },
  },
  E_DISPATCH_INPUT_UNBOUND: {
    severity: 'error',
    text: "{where}: input '{input}' of table '{table}' is not bound, and its column has no concept to read.",
    fix: {
      export:
        "Bind it in the entry's inputs (inputs: {{{input}: <expression>}}; null binds no value), or give the column a concept in tables/{table}.yaml.",
      editor:
        "Bind the input on the dispatch (null binds no value), or give the table's column a concept.",
    },
  },
  E_DISPATCH_KIND: {
    severity: 'error',
    text: "{where}: table '{table}' has runtime_abstract '{abstract}', which is not an abstract block of the project.",
    fix: {
      export:
        'Abstract blocks are not supported yet: set runtime_abstract: null in tables/{table}.yaml.',
      editor: 'Abstract blocks are not supported yet: choose no abstract block for the table.',
    },
  },
  E_DISPATCH_ARGS: {
    severity: 'error',
    text: "Table '{table}': {reason}.",
    fix: {
      export:
        "Give an args.<param> value only in rows whose target declares that parameter (its params), or declare it on the target; with runtime_abstract, put the arguments on the dispatch (args:), matching the abstract block's parameters, and remove the args.* columns from tables/{table}.yaml.",
      editor:
        "Set a per-row argument only in rows whose target declares that parameter, or declare it on the target; with an abstract block, set the arguments on the dispatch, matching the abstract block's parameters, and remove the per-row argument columns.",
    },
  },
  E_STATIC_UNRESOLVED: {
    severity: 'error',
    text: '{where}: {reason}.',
    fix: {
      export:
        "Output(), HasCapability() and OutputOption() take text literals; HasCapability() needs the output's capability statement in tricc.yaml capabilities.",
      editor:
        "Output(), HasCapability() and OutputOption() take text literals; HasCapability() needs the output's capability statement, loaded in the Outputs tab.",
    },
  },
  E_DISPATCH_NODE_UNSUPPORTED: {
    severity: 'error',
    text: '{where}: a dispatch in a page is not supported yet.',
    fix: {
      export:
        "Choose between activities in an intervention's segments: (dispatch: <table>) in tricc.yaml, or call one activity with a goto.",
      editor:
        "Choose between activities with a dispatch row in the intervention's Segments, or call one activity with a Go to.",
    },
  },
  W_DISPATCH_FIRST: {
    severity: 'warning',
    text: "{output}: {where}: rows {rows} of table '{table}' are left under conditions on patient data, and this output does not choose between segments at run time; row {row} ({target}) is used.",
    fix: {
      export:
        "Bind only export settings (Output(), HasCapability(), OutputOption()) to the table's inputs for this output, or build it with an output that has runtime_segment_dispatch (FHIR, OpenSRP).",
      editor:
        "Bind only export settings to the table's inputs for this output, or export it with an output that chooses at run time (FHIR, OpenSRP).",
    },
  },
  W_DISPATCH_PROVIDES: {
    severity: 'warning',
    text: "{output}: {where}: the targets of table '{table}' do not ask the same concepts; missing from the encounter when the target runs: {missing}.",
    fix: {
      export:
        'Check that no later activity needs a concept only some targets ask, or ask it in every target.',
      editor:
        'Check that no later activity needs a concept only some targets ask, or ask it in every target.',
    },
  },
  I_DISPATCH_RESOLVED: {
    severity: 'info',
    text: '{output}: {where}: {chosen}; left out: {left}.',
    fix: {
      export: 'Nothing to change: the pages left out are not read for this output.',
      editor: 'Nothing to change: the preview of this output dims the pages left out.',
    },
  },
  W_ACTIVITY_ID_DUPLICATE: {
    severity: 'warning',
    text: "Activity '{activity}' is defined in {kept} and again in {ignored}: {kept} is read, {ignored} is not.",
    fix: {
      export:
        'Give one of the two activities another id (activity ids are unique in the project), or remove the copy.',
      editor: 'Rename one of the two activities: activity ids are unique in the project.',
    },
  },
} as const satisfies Record<string, PendingMessage>

export type SegmentCode = keyof typeof PENDING_MESSAGES
export const SEGMENT_CODES = Object.keys(PENDING_MESSAGES) as SegmentCode[]

/**
 * As tricc_oo `render_message`: `text`, then `fix.<surface>` (the editor's by default), one space
 * between, then each `{placeholder}` replaced by its value (`{{` and `}}` are literal braces, as
 * in Python's `format_map`). A placeholder with no value is left as written.
 */
export function pendingMessage(
  code: SegmentCode,
  values: Record<string, string | number> = {},
  surface: 'editor' | 'export' = 'editor',
): string {
  const m: PendingMessage = PENDING_MESSAGES[code]
  return `${m.text} ${m.fix[surface]}`.replace(
    /\{\{|\}\}|\{(\w+)\}/g,
    (all, key: string | undefined) =>
      all === '{{' ? '{' : all === '}}' ? '}' : key! in values ? String(values[key!]) : all,
  )
}
