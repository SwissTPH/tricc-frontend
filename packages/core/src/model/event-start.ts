import type { UcumDuration } from './types.js'

/**
 * Event starts (fix/20261207-follow-up-start-lost.md): the static trigger of an
 * intervention, `start: on: event` in `tricc.yaml` (formerly `on: follow_up`), with UCUM
 * durations as tricc_oo reads them. Create task nodes are the dynamic trigger (`create-task.ts`).
 */

/** tricc_oo `converters/duration.py` `SECONDS_PER_UNIT` (`mo` is 30 days there too). */
export const UCUM_TIME_UNITS = { s: 1, min: 60, h: 3600, d: 86400, wk: 604800, mo: 2592000 }

const UCUM = /^\s*\+?(\d+(?:\.\d+)?)\s*([A-Za-z]+)\s*$/

/**
 * Seconds of a UCUM time quantity, as tricc_oo `parse_duration` reads it, or undefined when
 * tricc_oo would reject it (no unit, an unknown unit, a negative amount).
 */
export function ucumSeconds(value: UcumDuration): number | undefined {
  const match = UCUM.exec(value)
  if (!match) return undefined
  const size = UCUM_TIME_UNITS[match[2] as keyof typeof UCUM_TIME_UNITS]
  if (size === undefined) return undefined
  return Math.trunc(Number(match[1]) * size)
}
