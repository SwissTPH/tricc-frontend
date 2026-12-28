/**
 * The English texts of `@tricc/lang` (`texts/en.json`, 1.5.0 and later): the functions' docs
 * (`cql_function.<name>.docs`, and an output's own note `cql_function.<name>.docs.<key>`), the
 * capability features and contexts (`capability.feature.<name>`, `capability.context.<name>`) and
 * the outputs' descriptions (`output.<key>.description`). A translation is later a
 * `texts/<lang>.json` with the same keys, English as fallback. Light (JSON only): the main entry
 * imports it.
 */
import texts from '@tricc/lang/texts/en.json' with { type: 'json' }
import functions from '@tricc/lang/functions.json' with { type: 'json' }

const TEXTS: Readonly<Record<string, string>> = texts

/** The text of a translation key, else undefined. */
export function langText(key: string | undefined): string | undefined {
  return key === undefined ? undefined : TEXTS[key]
}

const DOC_KEYS = new Map<string, string>(
  functions.functions.flatMap((f) => ('doc' in f && f.doc ? [[f.name, f.doc] as const] : [])),
)

/** The doc of a catalogue function (its `doc` key in `functions.json`), else undefined. */
export function functionDoc(name: string): string | undefined {
  return langText(DOC_KEYS.get(name))
}

/** The outputs' own notes on a catalogue function, by output key (`cdss`, `fhir`…). */
export function functionOutputDocs(name: string): { output: string; text: string }[] {
  const key = DOC_KEYS.get(name)
  if (!key) return []
  return Object.entries(TEXTS)
    .filter(([k]) => k.startsWith(`${key}.`))
    .map(([k, text]) => ({ output: k.slice(key.length + 1), text }))
}

/** What a feature or a retrieval / prefill context means (`HasCapability()` names either). */
export function capabilityText(name: string): string | undefined {
  return langText(`capability.feature.${name}`) ?? langText(`capability.context.${name}`)
}
