/**
 * The parts of an element value a reviewer can edit in place when resolving a conflict
 * (feature/20261226-merge-conflicts.md): a text, a label, an expression, an option list. Each is
 * one line or paragraph of text at a path in the element's plain JSON.
 */

export type FieldPath = (string | number)[]

export interface EditableField {
  path: FieldPath
  label: string
  /** The proposal's text. */
  value: string
  /** The guideline's text now, for the same part ('' when it has none). */
  main: string
}

type Rec = Record<string, unknown>

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Fields that hold a text, a localized text or an expression, in the order they are shown. */
const FIELDS: [string, string][] = [
  ['title', 'Title'],
  ['name', 'Name'],
  ['label', 'Label'],
  ['display', 'Display'],
  ['definition', 'Definition'],
  ['text', 'Text'],
  ['hint', 'Hint'],
  ['help', 'Help'],
  ['value', 'Condition'],
  ['relevance', 'Relevance'],
  ['calculate', 'Calculation'],
  ['expression', 'Expression'],
  ['constraint', 'Constraint'],
  ['constraintMessage', 'Constraint message'],
]

const EXPRESSIONS = new Set(['relevance', 'calculate', 'expression', 'constraint'])

/** A language map: every value a string. */
function isLocalized(v: unknown): v is Record<string, string> {
  return isRecord(v) && Object.values(v).every((x) => typeof x === 'string')
}

/** Where one named field's text sits: itself, its language, or its expression. */
function textPath(field: string, p: unknown, m: unknown, lang: string): FieldPath | undefined {
  const sample = p ?? m
  if (typeof sample === 'string') return [field]
  if (
    EXPRESSIONS.has(field) &&
    isRecord(sample) &&
    ('expression' in sample || 'intent' in sample)
  ) {
    const e = sample['expression']
    return e === undefined || typeof e === 'string' ? [field, 'expression'] : undefined
  }
  if (isLocalized(sample)) return [field, lang]
  return undefined
}

function at(value: unknown, path: FieldPath): unknown {
  let v = value
  for (const step of path) {
    if (Array.isArray(v) && typeof step === 'number') v = v[step]
    else if (isRecord(v)) v = v[String(step)]
    else return undefined
  }
  return v
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/**
 * What can be edited in place on the proposal's value, given the guideline's value for the same
 * element. Empty when nothing is a known text (then only "Open in the proposal" helps).
 */
export function editableFields(proposal: unknown, main: unknown, lang: string): EditableField[] {
  if (typeof proposal === 'string')
    return [{ path: [], label: 'Text', value: proposal, main: text(main) }]
  if (!isRecord(proposal)) return []
  const m = isRecord(main) ? main : {}
  const out: EditableField[] = []
  for (const [field, label] of FIELDS) {
    if (proposal[field] === undefined && m[field] === undefined) continue
    const path = textPath(field, proposal[field], m[field], lang)
    if (!path) continue
    out.push({
      path,
      label: path.at(-1) === 'expression' && field !== 'expression' ? `${label} (CQL)` : label,
      value: text(at(proposal, path)),
      main: text(at(m, path)),
    })
  }
  const options = proposal['options']
  if (Array.isArray(options)) {
    const mainOptions = Array.isArray(m['options']) ? (m['options'] as unknown[]) : []
    options.forEach((option, i) => {
      if (!isRecord(option)) return
      const label = option['label']
      if (label !== undefined && !isLocalized(label)) return
      const same = mainOptions.find((o) => isRecord(o) && o['id'] === option['id'])
      out.push({
        path: ['options', i, 'label', lang],
        label: `Option ${String(option['name'] ?? option['id'] ?? i + 1)}`,
        value: text(at(option, ['label', lang])),
        main: text(at(same, ['label', lang])),
      })
    })
  }
  const designations = proposal['designations']
  if (Array.isArray(designations)) {
    const mainDesignations = Array.isArray(m['designations'])
      ? (m['designations'] as unknown[])
      : []
    designations.forEach((d, i) => {
      if (!isRecord(d) || typeof d['value'] !== 'string') return
      const use = (d['use'] as { code?: string } | undefined)?.code
      const same = mainDesignations.find(
        (x) =>
          isRecord(x) &&
          x['language'] === d['language'] &&
          (x['use'] as { code?: string } | undefined)?.code === use,
      )
      out.push({
        path: ['designations', i, 'value'],
        label: `Text ${String(d['language'])}${use ? ` (${use})` : ''}`,
        value: d['value'],
        main: text(at(same, ['value'])),
      })
    })
  }
  return out
}

/**
 * The value with the text at `path` replaced. An empty text removes the part (and a language
 * map or expression left empty), so clearing a field the guideline does not have makes the two
 * equal again. A designation's text is kept even empty: it is an entry of a list.
 */
export function withField(value: unknown, path: FieldPath, next: string): unknown {
  if (path.length === 0) return next
  type Container = Rec | unknown[]
  const get = (c: Container, step: string | number): unknown =>
    Array.isArray(c) ? c[Number(step)] : c[String(step)]
  const put = (c: Container, step: string | number, v: unknown) => {
    if (Array.isArray(c)) c[Number(step)] = v
    else c[String(step)] = v
  }
  const out = structuredClone(value) as Container
  const chain: Container[] = [out]
  for (const step of path.slice(0, -1)) {
    const container = chain[chain.length - 1]!
    let child = get(container, step)
    if (typeof child !== 'object' || child === null) {
      child = {}
      put(container, step, child)
    }
    chain.push(child as Container)
  }
  const last = path[path.length - 1]!
  const container = chain[chain.length - 1]!
  // A designation's text is kept even empty: it is an entry of a list.
  if (next !== '' || path[0] === 'designations' || Array.isArray(container)) {
    put(container, last, next)
    return out
  }
  delete (container as Rec)[String(last)]
  // Drop the language maps and expressions this left empty, from the inside out.
  for (let i = chain.length - 1; i > 0; i--) {
    const node = chain[i]!
    const parent = chain[i - 1]!
    if (!isRecord(node) || Object.keys(node).length > 0 || Array.isArray(parent)) break
    delete parent[String(path[i - 1])]
  }
  return out
}
