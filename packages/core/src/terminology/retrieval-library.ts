import type { CodeSystem, Concept, Project, Retrieval, RetrievalContext } from '../model/types.js'
import type { CallProblem } from '../lang/call-binding.js'
import {
  calculateCodeSystem,
  emptyCodeSystem,
  projectDictionaries,
  retrieveCodeSystem,
} from './dictionaries.js'
import { LOGIC_LIBRARY, projectLibraries, type LibraryEntry } from './logic-library/index.js'
import {
  conceptResource,
  contextUsesPeriod,
  effectiveFunction,
  RETRIEVAL_CONTEXTS,
  isRetrievalCode,
} from './retrieval.js'
import { defaultCodeSystem } from './dictionaries.js'
import { lookupConcept } from './usage.js'
import { conceptRefSystem, conceptRefText, parseConceptRef } from './concept-ref.js'

/**
 * Retrievals in the logic library (feature/20261201-calculate-functions.md §4, mirror
 * `tricc/feature/20261201-logic-library-retrievals.md`): a retrieval is a `define "#code"` whose
 * doc-comment tags hold what the form edits. The tags are the source of truth; the body is the
 * CQL the engine writes for FHIR (`retrievalCqlBody`): its Helper read with the records query
 * inlined, on one line, so the file is a complete library.
 *
 * ```cql
 * /*
 *  * @retrieval.context: history
 *  * @retrieval.function: Latest
 *  * @retrieval.reads: weight
 *  * @retrieval.period: P30D
 *  *\/
 * define "#prev_weight":
 *   ValueAsDecimal(First(("HistoryObservations") O where ObservationHasCode(O, 'weight') and (O.effective as FHIR.dateTime).value >= Now() - 30 days sort by (effective as FHIR.dateTime).value desc)).value)
 * ```
 *
 * A custom retrieval's body is its CQL with `{{code}}` and `{{period}}` filled in (a placeholder
 * is not standard CQL); the expression as written is kept in `@retrieval.cql` when it has
 * placeholders, and the XLSForm one in `@retrieval.xlsform`. The label and its translations
 * stay on the calculate-dictionary concept with the same code.
 */

export const RETRIEVAL_TAGS = {
  context: 'retrieval.context',
  function: 'retrieval.function',
  reads: 'retrieval.reads',
  period: 'retrieval.period',
  cql: 'retrieval.cql',
  xlsform: 'retrieval.xlsform',
} as const

const CQL = 'text/cql'
const XLSFORM = 'text/x-xlsform'

export const E_RETRIEVAL_TWICE = 'E_RETRIEVAL_TWICE'
export const E_RETRIEVAL_TAG = 'E_RETRIEVAL_TAG'

/** A retrieval of the project, from the logic library or (older projects) the dictionary. */
export interface ProjectRetrieval {
  code: string
  /** The label: the calculate concept's display (library), the entry's display (dictionary). */
  label?: string
  retrieval: Retrieval
  source: 'library' | 'dictionary'
  /** The library it is defined in. */
  library?: string
  problems: CallProblem[]
}

/** Whether a library entry is a retrieval: `define "#code"`. */
export function isRetrievalEntry(entry: LibraryEntry): boolean {
  return entry.kind === 'define' && isRetrievalCode(entry.code)
}

/** Read a retrieval from its tags. `reads` is `code` or `system|code`. */
export function retrievalFromEntry(
  project: Project,
  entry: LibraryEntry,
): { retrieval: Retrieval; problems: CallProblem[] } {
  const problems: CallProblem[] = []
  const tags = entry.tags
  const raw = (tags[RETRIEVAL_TAGS.context] ?? 'custom').trim().toLowerCase()
  const context = (RETRIEVAL_CONTEXTS as readonly string[]).includes(raw)
    ? (raw as RetrievalContext)
    : 'custom'
  if (context !== raw) {
    problems.push({
      code: E_RETRIEVAL_TAG,
      message: `Retrieval ${entry.code}: "${raw}" is not a place to read from (${RETRIEVAL_CONTEXTS.join(', ')}).`,
    })
  }
  for (const tag of Object.keys(tags)) {
    if (tag.startsWith('retrieval.') && !Object.values(RETRIEVAL_TAGS).includes(tag as never)) {
      problems.push({
        code: E_RETRIEVAL_TAG,
        message: `Retrieval ${entry.code}: @${tag} is not a retrieval tag (${Object.values(RETRIEVAL_TAGS).join(', ')}).`,
      })
    }
  }
  const r: Retrieval = { context }
  const fn = tags[RETRIEVAL_TAGS.function]?.trim()
  if (fn) r.function = fn
  const reads = tags[RETRIEVAL_TAGS.reads]?.trim()
  if (reads) r.reads = readsKey(project, reads)
  const period = tags[RETRIEVAL_TAGS.period]?.trim()
  if (period) r.period = period
  if (context === 'custom') {
    const cql = tags[RETRIEVAL_TAGS.cql]?.trim() || entry.body
    const xlsform = tags[RETRIEVAL_TAGS.xlsform]?.trim()
    r.expressions = [
      ...(cql ? [{ language: CQL, expression: cql }] : []),
      ...(xlsform ? [{ language: XLSFORM, expression: xlsform }] : []),
    ]
  }
  return { retrieval: r, problems }
}

/** `code` or `system|code` → the concept key, the system found as the engine finds it. */
function readsKey(project: Project, text: string): { system: string; code: string } {
  const ref = parseConceptRef(text)
  const cs = conceptRefSystem(project, ref)
  return { system: cs?.url ?? ref.system ?? defaultCodeSystem(project)?.url ?? '', code: ref.code }
}

/** How `reads` is written: the code alone when that is enough, else `system|code`. */
function readsText(project: Project, reads: { system: string; code: string }): string {
  return conceptRefText(project, reads)
}

/** Every retrieval: the logic library's first, then the retrieval dictionary's (older projects). */
export function projectRetrievals(project: Project): ProjectRetrieval[] {
  const out: ProjectRetrieval[] = []
  const seen = new Map<string, ProjectRetrieval>()
  const labels = calculateCodeSystem(project)
  for (const lib of projectLibraries(project)) {
    for (const entry of lib.entries) {
      if (!isRetrievalEntry(entry) || entry.error) continue
      const { retrieval, problems } = retrievalFromEntry(project, entry)
      const label = labels?.concepts[entry.code]?.display
      const pr: ProjectRetrieval = {
        code: entry.code,
        ...(label ? { label } : {}),
        retrieval,
        source: 'library',
        library: lib.key,
        problems,
      }
      const twice = seen.get(entry.code)
      if (twice) {
        twice.problems.push({
          code: E_RETRIEVAL_TWICE,
          message: `Retrieval ${entry.code} is defined twice (${twice.library} and ${lib.key}). Keep one.`,
        })
        continue
      }
      seen.set(entry.code, pr)
      out.push(pr)
    }
  }
  const cs = retrieveCodeSystem(project)
  for (const code of cs?.conceptOrder ?? []) {
    const concept = cs!.concepts[code]
    if (!concept) continue
    const twice = seen.get(code)
    if (twice) {
      twice.problems.push({
        code: E_RETRIEVAL_TWICE,
        message: `Retrieval ${code} is in the logic library and in the retrieval dictionary. Keep one.`,
      })
      continue
    }
    const pr: ProjectRetrieval = {
      code,
      ...(concept.display ? { label: concept.display } : {}),
      retrieval: concept.retrieval ?? { context: 'custom' },
      source: 'dictionary',
      problems: [],
    }
    seen.set(code, pr)
    out.push(pr)
  }
  return out
}

// --- the CQL body: a port of tricc_oo/converters/fhir/populate_helper.retrieval_library_body ---

const PATIENT_CQL: Record<string, string> = {
  AgeInDays: 'AgeInDays',
  AgeInWeeks: 'CalculateAgeInWeeks(PatientBirthDate)',
  AgeInMonths: 'AgeInMonths',
  AgeInYears: 'AgeInYears',
  DateOfBirth: 'PatientBirthDate',
  Sex: 'PatientGender',
  DeceasedDateTime: '(PatientRecord.deceased as FHIR.dateTime).value',
  FullName:
    "Combine((First(PatientRecord.name).given) G return G.value, ' ') & ' ' & First(PatientRecord.name).family.value",
  FirstName: 'First(First(PatientRecord.name).given).value',
  MiddleName: 'First(Skip(First(PatientRecord.name).given, 1)).value',
  LastName: 'First(PatientRecord.name).family.value',
  Telecom: 'First(PatientRecord.telecom).value.value',
  Photo: 'First(PatientRecord.photo).url.value',
}
const PATIENT_FIELDS: Record<string, string> = {
  sex: 'PatientGender',
  gender: 'PatientGender',
  age: 'AgeInYears',
  birthdate: 'PatientBirthDate',
  dob: 'PatientBirthDate',
  date_of_birth: 'PatientBirthDate',
}
const VALUE_CQL: Record<string, string> = {
  FacilityValue: 'GetFacilityValue',
  PractitionerValue: 'GetPractitionerValue',
  LocationValue: 'GetLocationValue',
}
/** TRICC data type → the Questionnaire item type an Observation value is read as. */
const ITEM_TYPE: Record<string, string> = {
  integer: 'integer',
  decimal: 'decimal',
  quantity: 'decimal',
  boolean: 'boolean',
  date: 'date',
  coded: 'string',
  string: 'string',
  text: 'string',
}
const VALUE_AS: Record<string, string> = {
  string: 'ValueAsString',
  decimal: 'ValueAsDecimal',
  integer: 'ValueAsInteger',
  boolean: 'ValueAsBoolean',
  date: 'ValueAsDate',
}
/**
 * A concept's records per FHIR resource (engine `populate_helper._RECORDS`): the alias, the shared
 * define by context, the match (`{code}`, and `{start}` for a drug's validity window) and the
 * time a history window applies to (none for a drug: the validity rule is the window).
 */
const RECORDS: Record<
  string,
  { alias: string; sources: { encounter: string; history: string }; match: string; time?: string }
> = {
  Observation: {
    alias: 'O',
    sources: { encounter: 'EncounterObservations', history: 'HistoryObservations' },
    match: "ObservationHasCode(O, '{code}')",
    time: '(O.effective as FHIR.dateTime).value',
  },
  Condition: {
    alias: 'C',
    sources: { encounter: 'EncounterConditions', history: 'HistoryConditions' },
    match:
      "ConditionHasCode(C, '{code}') and ConditionVerificationCode(C) != 'refuted' and ConditionVerificationCode(C) != 'entered-in-error'",
    time: 'ConditionDate(C)',
  },
  Procedure: {
    alias: 'P',
    sources: { encounter: 'EncounterProcedures', history: 'HistoryProcedures' },
    match: "ProcedureHasCode(P, '{code}')",
    time: 'ProcedureTime(P)',
  },
  MedicationRequest: {
    alias: 'M',
    sources: { encounter: 'EncounterMedicationRequests', history: 'HistoryMedicationRequests' },
    match: "MedicationRequestHasCode(M, '{code}') and IsValidMedicationRequest(M, {start}, Now())",
  },
  MedicationDispense: {
    alias: 'D',
    sources: { encounter: 'EncounterMedicationDispenses', history: 'HistoryMedicationDispenses' },
    match: "MedicationDispenseHasCode(D, '{code}')",
    time: 'D.whenHandedOver.value',
  },
}
/** Sort key of each resource's records (engine `_RECORDS_SORT`). */
const RECORDS_SORT: Record<string, string> = {
  Observation: '(effective as FHIR.dateTime).value',
  Condition: 'recordedDate.value',
  Procedure: '(performed as FHIR.dateTime).value',
  MedicationRequest: 'authoredOn.value',
  MedicationDispense: 'whenHandedOver.value',
}
/** `resource.function` → the read of `{records}` (engine `_RECORD_READS`); missing: unsupported. */
const RECORD_READS: Record<string, string> = {
  'Observation.Latest': 'First({records}).value',
  'Observation.Exists': 'exists({records})',
  'Observation.Count': 'Count({records})',
  'Observation.LatestDate': '(First({records}).effective as FHIR.dateTime).value',
  'Condition.Latest': 'exists({records})',
  'Condition.Exists': 'exists({records})',
  'Condition.Count': 'Count({records})',
  'Condition.LatestDate': 'Max(({records}) C return ConditionDate(C))',
  'Procedure.Latest': 'exists({records})',
  'Procedure.Exists': 'exists({records})',
  'Procedure.Count': 'Count({records})',
  'Procedure.LatestDate': 'Max(({records}) P return ProcedureTime(P))',
  'MedicationRequest.Latest': 'exists({records})',
  'MedicationRequest.Exists': 'exists({records})',
  'MedicationRequest.Count': 'Count({records})',
  'MedicationRequest.LatestDate': 'First({records}).authoredOn.value',
  'MedicationRequest.Dosage': 'MedicationRequestDosage(First({records}))',
  'MedicationRequest.Drug': 'MedicationRequestCode(First({records}))',
  'MedicationRequest.Duration': 'MedicationRequestDuration(First({records}))',
  'MedicationRequest.Quantity': 'MedicationRequestQuantity(First({records}))',
  'MedicationRequest.Dispensed': 'MedicationRequestDispensed(First({records}))',
  'MedicationDispense.Latest': 'exists({records})',
  'MedicationDispense.Exists': 'exists({records})',
  'MedicationDispense.Count': 'Count({records})',
  'MedicationDispense.LatestDate': 'Max(({records}) D return D.whenHandedOver.value)',
}

/**
 * The records query of a timed retrieval, on one line (engine `records_define_body`, whitespace
 * joined): the concept's records in the encounter or the window, latest first.
 */
function recordsQuery(
  resource: string,
  context: 'encounter' | 'history',
  code: string,
  since: string | undefined,
): string {
  const { alias, sources, match, time } = RECORDS[resource]!
  let where = match.replace('{code}', () => code).replace('{start}', () => since ?? 'Now()')
  if (since && time) where += ` and ${time} >= ${since}`
  return `("${sources[context]}") ${alias} where ${where} sort by ${RECORDS_SORT[resource]} desc`
}

/** `P3M` → `Now() - 3 months`; undefined for a time part or no amount (engine `cql_lookback_start`). */
export function cqlLookbackStart(period: string | undefined): string | undefined {
  const m =
    /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
      (period ?? '').trim(),
    )
  if (!m || m.slice(5).some(Boolean)) return undefined
  const units = [
    ['year', 'years'],
    ['month', 'months'],
    ['week', 'weeks'],
    ['day', 'days'],
  ]
  const parts = m
    .slice(1, 5)
    .map((amount, i) => (amount && +amount ? `${+amount} ${units[i]![+amount === 1 ? 0 : 1]}` : ''))
    .filter(Boolean)
  return parts.length ? `Now() - ${parts.join(' - ')}` : undefined
}

/** `P30D` → `30 days` (a single unit; engine `cql_quantity`). */
function cqlQuantity(period: string): string | undefined {
  const m =
    /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
      period.trim(),
    )
  if (!m) return undefined
  const names = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second']
  const parts = m
    .slice(1)
    .map((a, i) => [a ? +a : 0, names[i]!] as const)
    .filter(([a]) => a)
  if (parts.length !== 1) return undefined
  const [amount, unit] = parts[0]!
  return `${amount} ${amount === 1 ? unit : `${unit}s`}`
}

/** The CQL of a custom retrieval with `{{code}}` and `{{period}}` filled (engine `custom_expression`). */
export function customCql(r: Retrieval): string | undefined {
  const text = r.expressions?.find((e) => e.language === CQL)?.expression
  if (!text) return undefined
  const filled = text
    .replace(/\{\{\s*code\s*\}\}/g, r.reads ? `"${r.reads.code}"` : '{{code}}')
    .replace(/\{\{\s*period\s*\}\}/g, (m) => (r.period ? (cqlQuantity(r.period) ?? m) : m))
    .trim()
  // A placeholder with no value is not CQL: the body is null, the template stays in its tag.
  return /\{\{/.test(filled) ? undefined : filled
}

/**
 * The CQL body of a retrieval's `define "#code"` in a logic library, as the engine writes it
 * (`retrieval_library_body`): the FHIR Helper read with its records query inlined, on one line.
 * `null` when it has none (a custom one without CQL, a read the engine does not support).
 */
export function retrievalCqlBody(project: Project, r: Retrieval): string {
  const fn = effectiveFunction(r)
  if (r.context === 'custom' || !fn) return customCql(r) || 'null'
  const code = (r.reads?.code ?? '').replace(/'/g, "\\'")
  const read = lookupConcept(project, r.reads)
  if (PATIENT_CQL[fn.code]) return PATIENT_CQL[fn.code]!
  if (fn.code === 'PatientValue')
    return PATIENT_FIELDS[code.toLowerCase()] ?? `GetPatientValue('${code}')`
  if (VALUE_CQL[fn.code]) return `${VALUE_CQL[fn.code]}('${code}')`
  if (r.context !== 'encounter' && r.context !== 'history') return 'null'
  // an unmapped resource (Encounter, Patient…) reads as an Observation, as the engine does
  const mapped = conceptResource(read?.conceptType)
  const resource = RECORDS[mapped] ? mapped : 'Observation'
  const template = RECORD_READS[`${resource}.${fn.code}`]
  if (!template) return 'null'
  const since = r.context === 'history' ? cqlLookbackStart(r.period) : undefined
  let records = `(${recordsQuery(resource, r.context, code, since)})`
  if (resource === 'Observation' && r.context === 'encounter' && fn.code === 'Latest')
    // the default repeat slot, as GetObservationValue
    records = `((${records}) O where ObservationRepeatIndex(O) is null or ObservationRepeatIndex(O) = 1)`
  const expression = template.replace('{records}', () => records)
  if (resource !== 'Observation' || fn.code !== 'Latest') return expression
  const valueType = fn.valueType === 'source' ? read?.dataType : fn.valueType
  const as = VALUE_AS[ITEM_TYPE[valueType ?? 'string'] ?? 'string']
  return as ? `${as}(${expression})` : expression
}

/** The doc comment and `define "#code"` of a retrieval, as the editor writes it. */
export function retrievalEntryText(project: Project, code: string, r: Retrieval): string {
  const lines = [` * @${RETRIEVAL_TAGS.context}: ${r.context}`]
  if (r.function) lines.push(` * @${RETRIEVAL_TAGS.function}: ${r.function}`)
  if (r.reads) lines.push(` * @${RETRIEVAL_TAGS.reads}: ${readsText(project, r.reads)}`)
  if (r.period && contextUsesPeriod(r.context))
    lines.push(` * @${RETRIEVAL_TAGS.period}: ${r.period}`)
  const body = retrievalCqlBody(project, r)
  if (r.context === 'custom') {
    const cql = r.expressions?.find((e) => e.language === CQL)?.expression.trim()
    if (cql && cql !== body) lines.push(` * @${RETRIEVAL_TAGS.cql}: ${oneLine(cql)}`)
    const xls = r.expressions?.find((e) => e.language === XLSFORM)?.expression.trim()
    if (xls) lines.push(` * @${RETRIEVAL_TAGS.xlsform}: ${oneLine(xls)}`)
  }
  return `/*\n${lines.join('\n')}\n */\ndefine "${code}":\n  ${body.replace(/\n/g, '\n  ')}`
}

/** A tag value is read back with its lines joined by a space, so it is written on one line. */
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').replace(/\*\//g, '* /')

// --- saving ---------------------------------------------------------------------------

/** What saving a retrieval writes: the library entry and its label concept. */
export interface RetrievalSave {
  library: string
  code: string
  text: string
  /** The code it had, when renamed: that entry and label concept go. */
  previous?: string
  createCodeSystem?: CodeSystem
  system: string
  /** The label concept in the calculate dictionary; undefined: none (no label). */
  concept?: Concept
}

/**
 * Plan the save of a retrieval into the logic library (or the library it is in). Its label and
 * translations go to the calculate concept with the same code.
 */
export function planRetrievalSave(
  project: Project,
  draft: {
    code: string
    label?: string
    retrieval: Retrieval
    designations?: Concept['designations']
  },
  opts: { library?: string; previous?: string } = {},
): RetrievalSave {
  const library =
    opts.library ??
    projectRetrievals(project).find((r) => r.code === (opts.previous ?? draft.code))?.library ??
    LOGIC_LIBRARY
  const calc = calculateCodeSystem(project)
  const createCodeSystem = calc
    ? undefined
    : emptyCodeSystem(projectDictionaries(project).find((d) => d.kind === 'calculate')!)
  const system = (calc ?? createCodeSystem)!.url
  const existing = calc?.concepts[opts.previous ?? draft.code]
  let concept: Concept | undefined
  if (draft.label || existing || draft.designations?.length) {
    concept = { ...(existing ?? { designations: [] }), system, code: draft.code } as Concept
    delete concept.retrieval
    if (draft.label) concept.display = draft.label
    else delete concept.display
    if (draft.designations) concept.designations = draft.designations
  }
  return {
    library,
    code: draft.code,
    text: retrievalEntryText(project, draft.code, draft.retrieval),
    ...(opts.previous && opts.previous !== draft.code ? { previous: opts.previous } : {}),
    ...(createCodeSystem && concept ? { createCodeSystem } : {}),
    system,
    ...(concept ? { concept } : {}),
  }
}

/** The retrieval codes of the project: the logic library's and the retrieval dictionary's. */
export function projectRetrievalCodes(project: Project): Set<string> {
  return new Set(projectRetrievals(project).map((r) => r.code))
}
