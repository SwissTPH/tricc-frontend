import { functionDoc, functionOutputDocs } from '@tricc/core'

/**
 * Plain-language names for the catalogue functions (`@tricc/core/lang` `FUNCTIONS`), used by the
 * readable view and the Insert menu (feature/20261128-cql-editor-and-readable-view.md §1.2). The
 * longer doc of a function comes from `@tricc/lang` (`functionHelp`).
 *
 * `params` repeats the catalogue's argument names so the menu can offer a call before the
 * parser module has loaded; a test checks both lists agree.
 */
export interface FunctionLabel {
  label: string
  help: string
  params: string[]
  /** Reads stored data (catalogue `reads` other than `none`): not allowed in a block. */
  reads?: 'patient' | 'encounter' | 'history' | 'context'
}

const value = ['value']
const code = ['code']
const zscore = ['chart', 'sex', 'x', 'value']
const table = ['table', 'inputs']
const history = ['code', 'period', 'reverseOrderPosition', 'repeatIndex']
const since = ['code', 'since', 'reverseOrderPosition', 'repeatIndex']

export const FUNCTION_LABELS: Record<string, FunctionLabel> = {
  AgeInYears: {
    label: 'age in years',
    help: "The patient's age in whole years.",
    params: [],
    reads: 'patient',
  },
  AgeInMonths: {
    label: 'age in months',
    help: "The patient's age in whole months.",
    params: [],
    reads: 'patient',
  },
  AgeInDays: {
    label: 'age in days',
    help: "The patient's age in days.",
    params: [],
    reads: 'patient',
  },
  Coalesce: {
    label: 'first known of',
    help: 'The first value that is not empty.',
    params: ['values'],
  },
  Concatenate: { label: 'joined text', help: 'The texts joined together.', params: ['texts'] },
  iZScore: {
    label: 'z-score (inverse)',
    help: 'Inverse z-score from a growth chart.',
    params: zscore,
  },
  ZScore: { label: 'z-score', help: 'Z-score of a value on a growth chart.', params: zscore },
  Izscore: {
    label: 'z-score (inverse)',
    help: 'Inverse z-score from a growth chart.',
    params: zscore,
  },
  Zscore: { label: 'z-score', help: 'Z-score of a value on a growth chart.', params: zscore },
  Round: {
    label: 'rounded',
    help: 'The value rounded, to a number of decimals if given.',
    params: ['value', 'precision'],
  },
  Integer: { label: 'whole number of', help: 'The value as a whole number.', params: value },
  DMN: {
    label: 'decision table',
    help: 'The output of a decision table, first matching row.',
    params: table,
  },
  DMNFirst: {
    label: 'decision table (first row)',
    help: 'The output of the first matching row.',
    params: table,
  },
  DMNList: {
    label: 'decision table (every row)',
    help: 'The outputs of every matching row.',
    params: table,
  },
  DrugDosage: { label: 'drug dosage table', help: 'The dose from a dosage table.', params: table },
  HasQualifier: {
    label: 'has qualifier',
    help: 'Whether a value carries a qualifier.',
    params: ['value', 'qualifier'],
  },
  DateTimeToDecimal: {
    label: 'date as number',
    help: 'A date and time as a decimal number.',
    params: value,
  },
  ToDate: { label: 'as date', help: 'The value as a date.', params: value },
  ToDecimal: { label: 'as decimal', help: 'The value as a decimal number.', params: value },
  ToInteger: { label: 'as whole number', help: 'The value as a whole number.', params: value },
  ToString: { label: 'as text', help: 'The value as text.', params: value },
  ToBoolean: { label: 'as yes/no', help: 'The value as yes or no.', params: value },
  Count: { label: 'number of', help: 'How many values the list holds.', params: ['values'] },
  DiagnosisList: { label: 'list of diagnoses', help: 'The diagnoses found so far.', params: [] },
  Today: { label: 'today', help: "Today's date.", params: [] },
  // Static functions (catalogue `static: true`): known when the form is built, one value per output.
  OutputStrategy: {
    label: 'output strategy being built',
    help: "The key of the output being built: 'cht', 'cht_hf', 'fhir', 'opensrp'… Known when the form is built. Prefer HasCapability() where a capability says it.",
    params: [],
  },
  HasCapability: {
    label: 'output can',
    help: 'True when the output being built has this feature or context (its capability statement). Known when the form is built.',
    params: ['name'],
  },
  OutputOption: {
    label: 'output setting',
    help: 'The value of tricc.yaml outputs.<key>.<path> for the output being built, after its defaults; null when unset.',
    params: ['path'],
  },
  Now: { label: 'now', help: 'The current date and time.', params: [] },
  GetContentVersion: {
    label: 'content version',
    help: 'The version of the guideline content.',
    params: [],
  },
  Abs: { label: 'absolute value of', help: 'The value without its sign.', params: value },
  Min: { label: 'smallest of', help: 'The smallest of the values.', params: ['values'] },
  Max: { label: 'largest of', help: 'The largest of the values.', params: ['values'] },
  Sum: { label: 'sum of', help: 'The values added up.', params: ['values'] },
  FormatDate: {
    label: 'formatted date',
    help: 'A date written in a format.',
    params: ['value', 'format'],
  },
  Length: { label: 'length of', help: 'How many characters the text has.', params: ['text'] },
  NormalizeSpace: {
    label: 'trimmed text',
    help: 'The text with extra spaces removed.',
    params: ['text'],
  },
  Matches: {
    label: 'matches pattern',
    help: 'Whether the text matches a pattern.',
    params: ['text', 'pattern'],
  },
  CountSelected: {
    label: 'number selected in',
    help: 'How many answers are selected.',
    params: ['question'],
  },
  GetRepeatedValue: {
    label: 'repeated value',
    help: 'A value of one repeat in this encounter.',
    params: ['code', 'repeatIndex'],
    reads: 'encounter',
  },
  GetPatientValue: {
    label: 'patient value',
    help: 'A value stored on the patient.',
    params: code,
    reads: 'patient',
  },
  GetEncounterValue: {
    label: 'encounter value',
    help: 'A value recorded in this encounter.',
    params: ['code', 'repeatIndex', 'period'],
    reads: 'encounter',
  },
  GetEncounterObservationValue: {
    label: 'encounter observation',
    help: 'An observation recorded in this encounter.',
    params: ['code', 'repeatIndex', 'period'],
    reads: 'encounter',
  },
  GetEncounterConditionValue: {
    label: 'encounter condition',
    help: 'A condition recorded in this encounter.',
    params: code,
    reads: 'encounter',
  },
  GetObservationValue: {
    label: 'observation',
    help: 'An observation recorded in this encounter.',
    params: code,
    reads: 'encounter',
  },
  GetConditionValue: {
    label: 'condition',
    help: 'A condition recorded in this encounter.',
    params: code,
    reads: 'encounter',
  },
  GetHistoryObservation: {
    label: 'past observation',
    help: 'An observation from an earlier encounter.',
    params: history,
    reads: 'history',
  },
  GetHistoryObservationValue: {
    label: 'past observation value',
    help: 'The value of an observation from an earlier encounter.',
    params: history,
    reads: 'history',
  },
  GetHistoryObservationSince: {
    label: 'past observation since',
    help: 'An earlier observation made after a date.',
    params: since,
    reads: 'history',
  },
  GetHistoryObservationValueSince: {
    label: 'past observation value since',
    help: 'The value of an earlier observation made after a date.',
    params: since,
    reads: 'history',
  },
  GetHistoryObservationCodesSince: {
    label: 'past observation codes since',
    help: 'The codes observed after a date.',
    params: ['code', 'since'],
    reads: 'history',
  },
  GetHistoryCondition: {
    label: 'past condition',
    help: 'A condition from an earlier encounter.',
    params: code,
    reads: 'history',
  },
  GetHistoryConditionValue: {
    label: 'past condition value',
    help: 'The value of a condition from an earlier encounter.',
    params: code,
    reads: 'history',
  },
  Retrieve: {
    label: 'retrieval',
    help: "A project retrieval by name, or a concept's latest value in a window (e.g. 'P3M'), or one of its fields (e.g. 'date', 'count').",
    params: ['code', 'window', 'field'],
    reads: 'history',
  },
  GetPractitionerValue: {
    label: 'practitioner value',
    help: 'A value about the health worker.',
    params: code,
    reads: 'context',
  },
  GetLocationValue: {
    label: 'location value',
    help: 'A value about the location.',
    params: code,
    reads: 'context',
  },
  GetFacilityValue: {
    label: 'facility value',
    help: 'A value about the facility.',
    params: code,
    reads: 'context',
  },
}

/**
 * The doc of a function for a tooltip: `@tricc/lang`'s (`functions.json` `doc`, English in
 * `texts/en.json`) when the catalogue has one, else the short help.
 */
export function functionHelp(name: string): string | undefined {
  return functionDoc(name) ?? FUNCTION_LABELS[name]?.help
}

/** `functionHelp`, then each output's own note on the function (`fhir: …`), one per line. */
export function functionHelpByOutput(name: string): string | undefined {
  const notes = functionOutputDocs(name).map((d) => `${d.output}: ${d.text}`)
  const help = functionHelp(name)
  return help === undefined ? undefined : [help, ...notes].join('\n')
}

/** The call text the Insert menu adds: `Name(arg, arg)`, and where the first argument starts. */
export function functionCallText(
  name: string,
  projectParams?: readonly string[],
): { text: string; select?: [number, number] } {
  // A project function: its parameter names (feature/20261201-calculate-functions.md §3).
  const params = projectParams ?? FUNCTION_LABELS[name]?.params ?? []
  const text = `${name}(${params.join(', ')})`
  if (params.length === 0) return { text }
  const start = name.length + 1
  return { text, select: [start, start + params[0]!.length] }
}
