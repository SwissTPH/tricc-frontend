/** The format version this build reads and writes. */
export const FORMAT_VERSION = '1.0.0'

/**
 * cpg-common-process names. Canonical ordering is tricc_oo's (PROCESSES /
 * PROCESS_ORDER in visitors/utils.py) — this list drives a dropdown, not the order,
 * and free text is permitted.
 */
export const CPG_PROCESSES = [
  'triage',
  'emergency-care',
  'registration',
  'history-and-physical',
  'local-urgent-care',
  'acute-tertiary-care',
  'diagnostic-testing',
  'determine-diagnosis',
  'provide-counseling',
  'dispense-medications',
  'monitor-and-follow-up-of-patient',
  'alerts-reminders-education',
  'discharge-referral-of-patient',
  'charge-for-service',
  'record-and-report',
] as const

export const TRIGGER_MODES = ['on-demand', 'planned', 'event'] as const

/** `planned` and `event` need the planning layer (tricc_oo/feature/careplan.md). Reserved. */
export const IMPLEMENTED_TRIGGER_MODES = ['on-demand'] as const
