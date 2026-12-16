/**
 * Per-viewer editor preferences.
 *
 * They belong to the person, not the project: they are never written to the project
 * folder, so two authors on one project can differ.
 */
export interface EditorPreferences {
  /** Lines of text a canvas node shows before it clamps. */
  labelLines: number
  /** Characters of a label shown in short places: answer links, the Insert data list. */
  labelChars: number
  /** The concept types the data dictionary offers. */
  conceptTypes: string[]
  /** An image wider than this, in pixels, is made smaller when it is added to the library. */
  imageMaxWidth: number
  /** How a Decision node is drawn: a rhombus (flowchart) or a rectangle (BPMN). */
  diagramStyle: DiagramStyle
  /** Pixels between side-by-side nodes and branches when Tidy layout arranges a diagram. */
  nodeGap: number
  /**
   * How a CQL expression opens: the readable version with the code folded, or both side by
   * side (tricc_platform feature/20261216-organisations-sharing.md §6).
   */
  cqlView: CqlView
  /**
   * What the person does (guided-authoring §2). It only sets defaults such as `cqlView`; it
   * never gives or removes a right.
   */
  authoringRoles: AuthoringRole[]
}

export const CQL_VIEWS = ['readable', 'both'] as const
export type CqlView = (typeof CQL_VIEWS)[number]

export const AUTHORING_ROLES = ['clinical', 'technical', 'terminology'] as const
export type AuthoringRole = (typeof AUTHORING_ROLES)[number]

export const AUTHORING_ROLE_LABELS: Record<AuthoringRole, string> = {
  clinical: 'Clinician',
  technical: 'IT / technical',
  terminology: 'Terminology',
}

/** The CQL view a profile suggests: a clinician starts on the readable version. */
export function cqlViewFor(roles: readonly AuthoringRole[]): CqlView {
  return roles.length > 0 && roles.every((r) => r === 'clinical') ? 'readable' : 'both'
}

export const DIAGRAM_STYLES = ['flowchart', 'bpmn'] as const
export type DiagramStyle = (typeof DIAGRAM_STYLES)[number]

/**
 * Concept types `tricc_oo` knows: the defaults it assigns by node type
 * (`converters/xml_to_tricc.py` `get_concept_type`) and the types its FHIR strategy maps to a
 * resource (`converters/fhir/concept_mapper.py`; matched case-insensitively).
 */
export const DEFAULT_CONCEPT_TYPES = [
  'Observation',
  'Value',
  'Condition',
  'Symptom-Finding',
  'Question',
  'Value',
  'InteractSet',
  'Diagnosis',
  'Calculation',
  'Misc',
  'Finding',
  'Symptom',
  'Sign',
  'Vital',
  'Test',
  'Lab',
  'LabSet',
  'Drug',
  'Medication',
  'Treatment',
  'Procedure',
  'Intervention',
  'Referral',
  'Service',
  'Encounter',
  'Patient',
] as const

export const LABEL_LINES_MIN = 1
export const LABEL_LINES_MAX = 6
export const LABEL_CHARS_MIN = 5
export const LABEL_CHARS_MAX = 80
export const IMAGE_WIDTH_MIN = 100
export const IMAGE_WIDTH_MAX = 4000
export const NODE_GAP_MIN = 16
export const NODE_GAP_MAX = 600

export const DEFAULT_PREFERENCES: EditorPreferences = {
  labelLines: 3,
  labelChars: 20,
  conceptTypes: [...DEFAULT_CONCEPT_TYPES],
  imageMaxWidth: 800,
  diagramStyle: 'bpmn',
  // Half the 200px node width plus 8: room for a Yes / No or answer label between branches.
  nodeGap: 108,
  cqlView: 'both',
  authoringRoles: [],
}

export interface PreferencesPort {
  current(): EditorPreferences
  update(patch: Partial<EditorPreferences>): void
  onChange(cb: () => void): () => void
}

/** Keep a stored or typed value inside what the editor can render. */
export function normalizePreferences(
  raw: Partial<EditorPreferences> | undefined,
): EditorPreferences {
  const lines = Math.round(Number(raw?.labelLines))
  const chars = Math.round(Number(raw?.labelChars))
  const width = Math.round(Number(raw?.imageMaxWidth))
  const gap = Math.round(Number(raw?.nodeGap))
  const types = Array.isArray(raw?.conceptTypes)
    ? raw.conceptTypes.map((t) => String(t).trim()).filter((t) => t !== '')
    : []
  const roles = Array.isArray(raw?.authoringRoles)
    ? AUTHORING_ROLES.filter((r) => raw.authoringRoles!.includes(r))
    : []
  const unique = types.filter(
    (t, i) => types.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i,
  )
  return {
    labelLines: Number.isFinite(lines)
      ? Math.min(LABEL_LINES_MAX, Math.max(LABEL_LINES_MIN, lines))
      : DEFAULT_PREFERENCES.labelLines,
    labelChars: Number.isFinite(chars)
      ? Math.min(LABEL_CHARS_MAX, Math.max(LABEL_CHARS_MIN, chars))
      : DEFAULT_PREFERENCES.labelChars,
    conceptTypes: unique.length > 0 ? unique : [...DEFAULT_CONCEPT_TYPES],
    imageMaxWidth: Number.isFinite(width)
      ? Math.min(IMAGE_WIDTH_MAX, Math.max(IMAGE_WIDTH_MIN, width))
      : DEFAULT_PREFERENCES.imageMaxWidth,
    diagramStyle: DIAGRAM_STYLES.includes(raw?.diagramStyle as DiagramStyle)
      ? (raw!.diagramStyle as DiagramStyle)
      : DEFAULT_PREFERENCES.diagramStyle,
    nodeGap:
      raw?.nodeGap !== undefined && Number.isFinite(gap)
        ? Math.min(NODE_GAP_MAX, Math.max(NODE_GAP_MIN, gap))
        : DEFAULT_PREFERENCES.nodeGap,
    cqlView: CQL_VIEWS.includes(raw?.cqlView as CqlView)
      ? (raw!.cqlView as CqlView)
      : DEFAULT_PREFERENCES.cqlView,
    authoringRoles: roles,
  }
}
