/**
 * The process numbers of intervention segments (feature/20261224-segments-and-dispatch.md §1,
 * contract C2): tricc_oo `PROCESS_ORDER` (`visitors/utils.py`) and the custom process rules.
 * `@tricc/lang` does not carry them.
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
