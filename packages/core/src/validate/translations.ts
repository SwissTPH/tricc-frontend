import type { Concept, Designation, Project } from '../model/types.js'
import {
  designationFlavour,
  designationInterventions,
  designationUse,
  type DesignationUse,
} from '../terminology/designation.js'
import { isRetrievalCode } from '../terminology/retrieval.js'
import { issue, type Issue } from './types.js'

/** The texts a translator fills in, in the order the concept window shows them. */
const USES: DesignationUse[] = ['display', 'q-display', 'hint', 'help']
const USE_LABELS: Record<DesignationUse, string> = {
  display: 'display name',
  'q-display': 'questionnaire text',
  hint: 'hint',
  help: 'help',
}

/** A text as compared: trimmed, whitespace collapsed. */
function norm(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

/** One text slot of a concept: a use, and the flavour it belongs to (undefined: default). */
interface Slot {
  use: DesignationUse
  flavour: string | undefined
}
const slotKey = (s: Slot) => `${s.use}|${s.flavour ?? ''}`
const slotLabel = (s: Slot) =>
  s.flavour === undefined ? USE_LABELS[s.use] : `${USE_LABELS[s.use]} (flavour ${s.flavour})`

/** The texts of a concept in one language, by slot; texts for one intervention are ignored. */
function textsIn(concept: Concept, lang: string, defaultLang: string): Map<string, string> {
  const out = new Map<string, string>()
  if (lang === defaultLang && norm(concept.display))
    out.set(slotKey({ use: 'display', flavour: undefined }), norm(concept.display))
  for (const d of concept.designations) {
    if (d.language !== lang || designationInterventions(d).length > 0) continue
    const use = designationUse(d)
    if (!use || !USES.includes(use)) continue
    const flavour = use === 'display' ? undefined : designationFlavour(d)
    const key = slotKey({ use, flavour })
    if (!out.has(key) && norm(d.value)) out.set(key, norm(d.value))
  }
  return out
}

function slotsOf(texts: Map<string, string>): Slot[] {
  return [...texts.keys()].map((k) => {
    const [use, flavour] = k.split('|') as [DesignationUse, string]
    return { use, flavour: flavour || undefined }
  })
}

function list(labels: string[]): string {
  return labels.length <= 1
    ? (labels[0] ?? '')
    : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/**
 * Translations of concept texts (feature/20261207-concept-language-tabs.md §2): a text of the
 * default language left empty in a project language, a translation copied from the original,
 * texts in a language the project does not list, and texts for one intervention, no longer
 * read.
 */
export function validateTranslations(project: Project): Issue[] {
  const issues: Issue[] = []
  const lang = project.languages.default
  const listed = new Set([lang, ...project.languages.available])
  const others = project.languages.available.filter((l) => l !== lang)
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c) continue
      const at = { conceptCode: code, codeSystem: cs.id, field: 'designation' }

      const ivTexts = c.designations.filter((d) => designationInterventions(d).length > 0)
      if (ivTexts.length > 0) {
        issues.push(
          issue(
            'concept.intervention-text',
            'warning',
            `"${code}" has ${ivTexts.length === 1 ? 'a text' : `${ivTexts.length} texts`} for one intervention. Texts for one intervention are no longer used: open the concept and remove ${ivTexts.length === 1 ? 'it' : 'them'}, or move the wording to a flavour.`,
            at,
          ),
        )
      }

      const unlisted = [
        ...new Set(
          c.designations.map((d: Designation) => d.language).filter((l) => !listed.has(l)),
        ),
      ]
      for (const l of unlisted.sort()) {
        issues.push(
          issue(
            'concept.language-not-in-project',
            'warning',
            l
              ? `"${code}" has texts in "${l}", which is not a language of this project. Add the language to the project, or remove those texts.`
              : `"${code}" has texts with no language. Open the concept and remove them.`,
            { ...at, language: l },
            l ? { label: `Add ${l} to the project`, kind: 'project.add-language' } : undefined,
          ),
        )
      }

      // A retrieval reads a value: it has no text for the health worker.
      if (c.retrieval || isRetrievalCode(code) || others.length === 0) continue
      const originals = textsIn(c, lang, lang)
      if (originals.size === 0) continue
      for (const l of others) {
        const texts = textsIn(c, l, lang)
        const missing: string[] = []
        const same: string[] = []
        for (const slot of slotsOf(originals)) {
          const own = texts.get(slotKey(slot))
          if (own === undefined) missing.push(slotLabel(slot))
          else if (own === originals.get(slotKey(slot))) same.push(slotLabel(slot))
        }
        if (missing.length > 0) {
          issues.push(
            issue(
              'text.untranslated',
              'warning',
              `"${code}" has no ${list(missing)} in "${l}". Open the concept and fill in the ${l} tab, or the ${lang} text is shown.`,
              { ...at, language: l },
            ),
          )
        }
        if (same.length > 0) {
          issues.push(
            issue(
              'text.same-as-default',
              'warning',
              `The ${list(same)} of "${code}" in "${l}" is the same as in "${lang}". Translate it, unless the wording is the same in both languages.`,
              { ...at, language: l },
            ),
          )
        }
      }
    }
  }
  return issues
}
