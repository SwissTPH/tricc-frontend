import { z } from 'zod'
import { localizedTextSchema } from './localized.js'
import { expressionSchema } from './expression.js'
import { FHIR_CODE, conceptRefSchema } from './concept.js'
import { NODE_TYPES, canonicalNodeType } from './node-types.js'

/**
 * Parameter types (tricc_oo block-params spec §2). The first four are the primitive ones the
 * editor offers by default; each declared one is a concept in the calculate dictionary. `name`,
 * `concept` and `expression` are substitution-only advanced types and have no concept.
 */
export const PARAM_TYPES = [
  'boolean',
  'number',
  'string',
  'choice',
  'name',
  'concept',
  'expression',
] as const
export type ParamType = (typeof PARAM_TYPES)[number]
export const PRIMITIVE_PARAM_TYPES: readonly ParamType[] = ['boolean', 'number', 'string', 'choice']

/**
 * Identifier fragment used for node `name` — what CQL references and what exports mangle.
 * A `-` is allowed so a name can be a terminology code: CQL quotes names, and `tricc_oo`
 * exports a `-` as `_`. A name may start with a digit, like a concept code (`2nd_dose`): CQL
 * quotes names, and `tricc_oo` prefixes such a name with `id_` where the form needs a letter first.
 */
export const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/

/**
 * A name in a building block or a parameterized page may hold `{{param}}`, substituted when the
 * page is built (tricc_oo block-params §4, §10): `fever_{{site}}` becomes `fever_axillary`.
 */
export const TEMPLATE_NAME_RE =
  /^(?:[A-Za-z0-9_.-]|\{\{\s*[a-z][a-z0-9_]*\s*(?:\|\s*raw\s*)?\}\})+$/

/** `text` made into a valid name: each other character becomes `_`, a leading `.` or `-` gets a `_`. */
export function toName(text: string): string {
  const name = text.replace(/[^A-Za-z0-9_.-]/g, '_')
  return /^[.-]/.test(name) ? `_${name}` : name
}

/**
 * Presentation only. Carries no semantics: removing every `ui` block must leave a project
 * that converts identically. feature/20260825-project-format.md §3.2.
 */
export const nodeUiSchema = z
  .object({
    x: z.number(),
    y: z.number(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    color: z.string().optional(),
    collapsed: z.boolean().optional(),
  })
  .strict()

export const edgeUiSchema = z
  .object({
    waypoints: z.array(z.object({ x: z.number(), y: z.number() }).strict()).optional(),
    labelOffset: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  })
  .strict()

export const optionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().regex(TEMPLATE_NAME_RE).optional(),
    label: localizedTextSchema.optional(),
    concept: conceptRefSchema.optional(),
    relevance: expressionSchema.optional(),
    is_none: z.boolean().optional(),
  })
  .strict()

/** A parameter name: what `{{name}}` and call-site `args` refer to. */
export const PARAM_NAME_RE = /^[a-z][a-z0-9_]*$/

/** A literal parameter value, a concept, or `{{name}}` (a string) bound to a setting of the caller. */
export const paramValueSchema = z.union([z.string(), z.number(), z.boolean(), conceptRefSchema])

/**
 * One `params` entry (tricc_oo block-params §2). Labels and help texts are on the parameter's
 * concept; `label` / `description` are read for draw.io and moved there.
 */
export const paramSchema = z
  .object({
    name: z.string().min(1),
    type: z.enum(PARAM_TYPES),
    options: z.array(z.string().min(1)).optional(),
    default: paramValueSchema.optional(),
    required: z.boolean().optional(),
    label: localizedTextSchema.optional(),
    description: localizedTextSchema.optional(),
  })
  .strict()

export const argsSchema = z.record(z.string().min(1), paramValueSchema)

export const notAvailableSchema = z
  .object({
    name: z.string().regex(NAME_RE).optional(),
    label: localizedTextSchema.optional(),
    concept: conceptRefSchema.optional(),
  })
  .strict()

export const mediaSchema = z.object({ image: z.string().min(1) }).strict()

/**
 * `wait.reference` — what must be complete before proceeding. Three forms:
 * a list of node names, an activity reference, or an expression.
 * feature/20260825-project-format.md §4.2.
 */
export const waitReferenceSchema = z.union([
  z.array(z.string().min(1)),
  z.object({ activity: z.string().min(1) }).strict(),
  z.object({ expression: z.string().min(1) }).strict(),
])

export const nodeSchema = z
  .object({
    id: z.string().min(1),
    type: z.preprocess(
      (v) => (typeof v === 'string' ? canonicalNodeType(v) : v),
      z.enum(NODE_TYPES),
    ),
    name: z.string().regex(TEMPLATE_NAME_RE, 'invalid node name').optional(),
    label: localizedTextSchema.optional(),
    hint: localizedTextSchema.optional(),
    help: localizedTextSchema.optional(),
    concept: conceptRefSchema.optional(),

    relevance: expressionSchema.optional(),
    calculate: expressionSchema.optional(),
    expression: expressionSchema.optional(),
    constraint: expressionSchema.optional(),
    constraintMessage: localizedTextSchema.optional(),

    required: z.boolean().optional(),
    default: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    /** Quantity. `unit` is the human-readable code (`C`, `kg`). */
    unit: z.string().min(1).optional(),
    unit_system: z.string().min(1).optional(),
    unit_code: z.string().min(1).optional(),

    repeat: z.number().int().optional(),
    instance: z.number().int().optional(),
    /** Show as: its own page; a section (true) or inline (false). */
    page: z.boolean().optional(),
    asGroup: z.boolean().optional(),
    /** The concept text the node shows (a flavour code of its concept). */
    flavour: z.string().min(1).optional(),

    // rhombus / wait
    reference: z.union([z.string().min(1), waitReferenceSchema]).optional(),

    // goto / link / block (Use block)
    link: z.string().min(1).optional(),
    args: argsSchema.optional(),

    // selects
    listName: z.string().min(1).optional(),
    /**
     * Legacy select `filter`. It is not used: select choices compile from the
     * options' relevance. Accepted so older files still load, then dropped.
     */
    filter: z.string().optional(),
    options: z.array(optionSchema).optional(),

    // diagnoses
    severity: z.enum(['light', 'mild', 'moderate', 'severe']).optional(),
    priority: z.number().int().optional(),

    // populate
    context: z
      .enum(['patient', 'facility', 'practitioner', 'location', 'encounter', 'history'])
      .optional(),
    period: z.string().optional(),
    /** The concept read: a code in the default dictionary, or `{system, code}` (fix #34). */
    source: z.union([z.string().regex(FHIR_CODE), conceptRefSchema]).optional(),

    // Process `start` only. `formId` is the old spelling; read and stored as `form_id`.
    // A value on any other node type is ignored on load.
    form_id: z.string().optional(),
    formId: z.string().optional(),
    process: z.string().optional(),

    // create_task (read from `continue_with` too). `delay` is an ISO-8601 period (P3D), not a
    // UCUM duration.
    intervention: z.string().min(1).optional(),
    condition: z.string().optional(),
    delay: z.string().optional(),

    media: mediaSchema.optional(),
    notAvailable: notAvailableSchema.optional(),

    /**
     * Deprecated. Read on load and preserved so nothing is lost, never written by the editor.
     * Superseded by concept-level persistence mapping —
     * tricc_oo/feature/20260826-concept-persistence-mapping.md.
     */
    save: z.string().optional(),

    /** The page group (section) the node is in. */
    group: z.string().min(1).optional(),
    ui: nodeUiSchema.optional(),
  })
  .strict()

/**
 * Edge branch semantics. `continue` is the spelling; `follow`/`suivre` are deprecated
 * aliases, read but never written. feature/20260825-project-format.md §5.
 */
export const DEPRECATED_CONTINUE = ['follow', 'suivre'] as const

export const edgeSchema = z
  .object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    /** Absent = unconditional. `yes`/`no`/`continue`, an integer score, or a CQL condition. */
    value: z.string().optional(),
    ui: edgeUiSchema.optional(),
  })
  .strict()

export const activitySchema = z
  .object({
    formatVersion: z.string().optional(),
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    title: localizedTextSchema.optional(),
    /** Free tags; a CPG process name is a process label (tricc#207 §2.1). */
    labels: z.union([z.array(z.string()), z.string()]).optional(),
    /** The process of a page rooted by `start`: kept as written (contract C3). */
    process: z.string().optional(),
    /** CQL. `tricc_oo` reads a string; the older `{intent, expression}` form is still read. */
    applicability: expressionSchema.optional(),
    /** Plain-language twin of `applicability`. */
    intent: localizedTextSchema.optional(),
    /** Parameters, declared and computed alike. */
    params: z.array(paramSchema).optional(),
    /** A block's outputs (template names). Absent: every input and calculation; `[]`: none. */
    outputs: z.array(z.string().regex(TEMPLATE_NAME_RE)).optional(),
    /** Legacy. Read and moved to the root `start`, then to the intervention name. */
    form_id: z.string().optional(),
    ui: z
      .object({
        viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).strict().optional(),
        comments: z
          .array(
            z
              .object({
                id: z.string().min(1),
                text: z.string(),
                color: z.enum(['yellow', 'blue', 'green', 'pink', 'grey']).default('yellow'),
                x: z.number(),
                y: z.number(),
                width: z.number().optional(),
                height: z.number().optional(),
                node: z.string().optional(),
              })
              .strict(),
          )
          .optional(),
      })
      .strict()
      .optional(),
    groups: z
      .array(
        z
          .object({
            id: z.string().min(1),
            name: z.string().min(1).optional(),
            label: localizedTextSchema.optional(),
            parent: z.string().min(1).optional(),
            page: z.boolean().optional(),
            asGroup: z.boolean().optional(),
            ui: z
              .object({
                x: z.number(),
                y: z.number(),
                width: z.number().positive(),
                height: z.number().positive(),
                color: z.enum(['yellow', 'blue', 'green', 'pink', 'grey']).default('grey'),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .optional(),
    nodes: z.array(nodeSchema),
    edges: z.array(edgeSchema).default([]),
  })
  .strict()

export type ActivityInput = z.infer<typeof activitySchema>
export type NodeInput = z.infer<typeof nodeSchema>
export type EdgeInput = z.infer<typeof edgeSchema>
export type OptionInput = z.infer<typeof optionSchema>
export type ParamInput = z.infer<typeof paramSchema>
