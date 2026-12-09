import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CONCEPT_CODE,
  DATA_TYPES,
  DESIGNATION_USES,
  PARAMETER_KIND,
  paramConceptCode,
  FLAVOUR_CODE,
  conceptFlavours,
  conceptRichText,
  conceptText,
  conceptUsage,
  designationFlavour,
  designationInterventions,
  designationText,
  designationUse,
  findCodeSystem,
  isUnscoped,
  projectDictionaries,
  RETRIEVAL_CODE,
  resolve,
  retrievalUsage,
  flavourScopeExtension,
  removeFlavour,
  renameFlavour,
  withConceptText,
  withDesignationText,
  type Concept,
  type ConceptKey,
  type Designation,
  type DesignationUse,
  type DisplayText,
  type Project,
} from '@tricc/core'
import {
  useCanWrite,
  useEditorPreferences,
  useMutate,
  useProjectSnapshot,
} from '../runtime/context.js'
import { RichTextField } from '../text/RichTextField.js'
import { ensureDictionary } from './codeSystems.js'
import { draggingFiles, imageFiles, useAddImages } from '../media/images.js'
import { withPictureFirst } from '../media/attach.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { UnitInput } from '../components/UnitInput.js'
import { SimpleSelect } from '../components/ui/select.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs.js'
import { WrappingInput } from '../components/WrappingInput.js'
import { Textarea } from '../components/ui/textarea.js'
import { RetrievalFields } from '../logic/RetrievalFields.js'
import { carryFlavourRenames, flavourUses, uniqueFlavour } from './flavours.js'
import { ChangeCodeDialog } from './ChangeCodeDialog.js'
import { AliasesField, cleanAliases } from './AliasesField.js'

const USE_LABELS: Record<DesignationUse, string> = {
  display: 'Display',
  'q-display': 'Questionnaire text',
  hint: 'Hint',
  help: 'Help',
}
const RICH: DesignationUse[] = ['q-display', 'hint', 'help']

function unique<T>(items: T[]): T[] {
  return [...new Set(items)]
}

/** A language code by name, in the project's default language (French for fr); undefined if unknown. */
function languageName(code: string, inLang: string): string | undefined {
  if (!code) return undefined
  try {
    const name = new Intl.DisplayNames([inLang, 'en'], { type: 'language' }).of(code)
    return name && name !== code ? name : undefined
  } catch {
    return undefined
  }
}

/** A text of a designation on one line, for a card. */
function toPlainText(d: Designation): string {
  const text = designationText(d)
  return typeof text === 'string' ? text : d.value
}

/**
 * What to open: an existing concept, or a new one to create (optionally prefilled). An
 * existing one opens on its default texts, on one `flavour`, or on a `newFlavour` added with
 * that code (made unique) and its questionnaire text prefilled
 * (feature/20261125-concept-text-flavours.md).
 */
export type ConceptTarget =
  | { key: ConceptKey; flavour?: string; newFlavour?: { code: string; text: DisplayText } }
  | { draft: Partial<Concept> & { code?: string } }

/** The tabs of the concept dialog. */
type ConceptTab = 'basic' | 'flavours' | 'translations'

/** What a save did beyond the concept: the code the flavour added on open ended with. */
export interface ConceptSaved {
  flavour?: string
}

/**
 * Edit one concept in a modal. Changes stay a draft until Save; Cancel discards them.
 * The same dialog serves the data dictionary and the concept of a node.
 */
export function ConceptDialog({
  target,
  onClose,
  onSaved,
  onOpenNode,
  onOpenActivity,
  translations = false,
}: {
  target: ConceptTarget
  onClose: () => void
  /** Called after Save with the saved concept. */
  onSaved?: (key: ConceptKey, saved: ConceptSaved) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
  /** Open the page a parameter concept belongs to. */
  onOpenActivity?: (activityId: string) => void
  /**
   * Show the texts in other languages and for one intervention, to translate them: in the
   * data dictionary, where translators work. Opened from a node, the dialog shows the default
   * language only, and keeps the other texts as they are.
   */
  translations?: boolean
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const { conceptTypes } = useEditorPreferences()
  const lang = project.languages.default
  const isNew = 'draft' in target
  const dictionaries = projectDictionaries(project)
  // A new concept goes to the dictionary it was opened for (the node's, the one on screen).
  const [system, setSystem] = useState(() =>
    isNew && target.draft.system && dictionaries.some((d) => d.url === target.draft.system)
      ? target.draft.system
      : dictionaries[0]!.url,
  )
  // The retrieval dictionary is offered only from itself: a node's concept is never a retrieval.
  const startedInRetrieve =
    isNew && dictionaries.find((d) => d.url === target.draft.system)?.kind === 'retrieve'
  const offered = dictionaries.filter((d) => (d.kind === 'retrieve') === startedInRetrieve)
  const existingCs = findCodeSystem(project, isNew ? system : target.key.system)
  const existing = isNew ? undefined : existingCs?.concepts[target.key.code]
  // A flavour added on open (New flavour… on a node): its first code, to report what it became.
  const [opening] = useState(() => {
    if (isNew || !existing || !target.newFlavour) return undefined
    const concept = structuredClone(existing)
    const code = uniqueFlavour(concept, target.newFlavour.code)
    return { concept: withFlavourRow(concept, lang, code, target.newFlavour.text), code }
  })
  const [draft, setDraft] = useState<Concept>(() =>
    opening
      ? opening.concept
      : existing
        ? structuredClone(existing)
        : ({
            code: '',
            designations: [],
            ...(isNew ? structuredClone(target.draft) : {}),
            system,
          } as Concept),
  )
  // Flavour renames in this dialog, current code → code when opened, so the nodes showing a
  // renamed flavour follow it on Save.
  const renamed = useRef(new Map<string, string>())
  // The flavour whose texts the fields show; undefined is the default one.
  // Basic information, the flavours with their texts, or (in the dictionary) translations. The
  // dialog opens on the texts, which is what a node's author edits; a retrieval has none.
  const [tab, setTab] = useState<ConceptTab>(() =>
    dictionaries.find((d) => d.url === (isNew ? target.draft.system : target.key.system))?.kind ===
    'retrieve'
      ? 'basic'
      : 'flavours',
  )
  const [flavour, setFlavour] = useState<string | undefined>(() =>
    opening ? opening.code : !isNew ? target.flavour : undefined,
  )
  // The checkbox stays while the dialog is open, so clearing the flag can be undone.
  const wasFuzzy = useRef(Boolean(existing?.fuzzy)).current
  const cardRef = useRef<HTMLDivElement>(null)
  const addImages = useAddImages()
  const [pictureOver, setPictureOver] = useState(false)
  // The Translations tab: each flavour's translations (languages other than the default, kept
  // while the dialog is open, even emptied), keyed by `flavourKey`, and the one picked.
  const [trCards, setTrCards] = useState<Record<string, string[]>>(() => {
    const cards: Record<string, string[]> = {}
    for (const d of draft.designations) {
      if (d.language === project.languages.default) continue
      const k = flavourKey(designationFlavour(d))
      if (!(cards[k] ??= []).includes(d.language)) cards[k].push(d.language)
    }
    return cards
  })
  const [trPicked, setTrPicked] = useState<{ flavour?: string; lang: string } | undefined>(
    undefined,
  )
  // Change code… (feature/20261209-concept-code-change-and-aliases.md §3) open on top.
  const [changingCode, setChangingCode] = useState(false)
  const readOnly = !canWrite
  // A parameter's concept is its declaration: edited in its page's settings, except its texts.
  const owner = existing?.kind === PARAMETER_KIND ? paramOwner(project, existing.code) : undefined
  const isParam = existing?.kind === PARAMETER_KIND
  const locked = readOnly || isParam

  useEffect(() => {
    cardRef.current?.querySelector<HTMLElement>('input:not([disabled]), textarea, select')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // An open select menu (the flavour picker) closes on its own, and the dialog stays.
      if (document.querySelector('[data-slot="select-content"]')) return
      // A dialog opened on top of this one (the text editor, the picture picker) closes first.
      const dialogs = document.querySelectorAll('[role="dialog"]')
      if (dialogs[dialogs.length - 1] !== cardRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  if (!isNew && !existing) {
    return null
  }

  const key = { system: existingCs?.url ?? draft.system, code: draft.code }
  // A retrieval (feature/20261109-project-retrievals.md) says what it reads, not what to ask.
  const isRetrieval =
    dictionaries.find((d) => d.url === (isNew ? system : key.system))?.kind === 'retrieve'
  const retrieval = draft.retrieval ?? { context: 'patient' as const }
  const uses = isNew ? [] : conceptUsage(project, key)
  const retrievalUses = isNew || !isRetrieval ? [] : retrievalUsage(project, key.code)
  const used = uses.length + retrievalUses.length
  const code = draft.code.trim()
  const missingLanguage = draft.designations.some((d) => !d.language.trim())
  const flavours = isRetrieval ? [] : conceptFlavours(draft)
  // The text of one use in the default language for a flavour (undefined: the default flavour).
  const textIndex = (use: DesignationUse, f: string | undefined) =>
    draft.designations.findIndex(
      (d) =>
        d.language === lang &&
        designationUse(d) === use &&
        (f === undefined
          ? isUnscoped(d)
          : designationFlavour(d) === f && designationInterventions(d).length === 0),
    )
  const originOf = (f: string) => renamed.current.get(f) ?? f
  const emptyFlavour = flavours.find(
    (f) => !draft.designations.some((d) => designationFlavour(d) === f && d.value.trim()),
  )
  const error = missingLanguage
    ? 'Give each text a language (en, fr, …).'
    : flavours.some((f) => !FLAVOUR_CODE.test(f))
      ? 'A flavour name uses lowercase letters, digits and _, like second or after_dose.'
      : emptyFlavour !== undefined
        ? `Give the flavour "${emptyFlavour}" a questionnaire text, hint or help.`
        : !isNew
          ? !draft.display?.trim()
            ? 'Give the concept a display.'
            : undefined
          : !code
            ? 'Give the concept a code.'
            : isRetrieval && !RETRIEVAL_CODE.test(code)
              ? 'A retrieval code is # followed by lowercase letters, digits and _, like #age_months.'
              : !isRetrieval && !CONCEPT_CODE.test(code)
                ? 'A code uses letters, digits, ".", "_" and "-".'
                : existingCs?.concepts[code]
                  ? 'The dictionary already has this code.'
                  : !draft.display?.trim()
                    ? 'Give the concept a display.'
                    : undefined

  const set = (patch: Partial<Concept>) => {
    const next = { ...draft, ...patch } as Concept
    for (const [k, v] of Object.entries(patch)) {
      // The code stays, even empty: the field shows it and the checks read it.
      if (k !== 'code' && (v === undefined || v === ''))
        delete (next as unknown as Record<string, unknown>)[k]
    }
    setDraft(next)
  }
  // The fields show the selected flavour's texts.
  const ownText = (use: DesignationUse): DisplayText => {
    const i = textIndex(use, flavour)
    return i >= 0 ? designationText(draft.designations[i]!) : ''
  }
  const setText = (use: DesignationUse, text: DisplayText) => {
    const i = flavour === undefined ? -1 : textIndex(use, flavour)
    // A flavour's text keeps its row while emptied, so the flavour does not vanish while typing.
    if (i >= 0) updateAt(i, withDesignationText(draft.designations[i]!, text))
    else setDraft(withConceptText(draft, use, lang, text, lang, flavour ? { flavour } : {}))
  }
  // An empty field of a flavour shows what it falls back to: the default flavour's text.
  // An empty field shows what the question falls back to, or what the field is for.
  const fallback = (use: DesignationUse) => {
    const inherited =
      flavour === undefined
        ? use === 'q-display'
          ? draft.display
          : undefined
        : conceptText(draft, use, lang, lang)
    if (inherited) return inherited
    return use === 'hint'
      ? 'Optional: a short note shown under the question'
      : use === 'help'
        ? 'Optional: more detail the health worker can open'
        : ''
  }
  const addFlavour = () => {
    const code = uniqueFlavour(draft, 'flavour')
    setDraft(
      withFlavourRow(draft, lang, code, conceptRichText(draft, 'q-display', lang, lang) ?? ''),
    )
    setFlavour(code)
  }
  const renameSelected = (to: string) => {
    if (flavour === undefined) return
    // A name already taken would merge two flavours: keep the old one until it is free.
    if (to !== flavour && flavours.includes(to)) return
    const was = originOf(flavour)
    renamed.current.delete(flavour)
    renamed.current.set(to, was)
    setDraft(renameFlavour(draft, flavour, to))
    // Its translations follow it.
    const { [flavourKey(flavour)]: cards, ...rest } = trCards
    setTrCards(cards ? { ...rest, [flavourKey(to)]: cards } : rest)
    if (trPicked?.flavour === flavour) setTrPicked({ ...trPicked, flavour: to })
    setFlavour(to)
  }
  const removeSelected = () => {
    if (flavour === undefined) return
    renamed.current.delete(flavour)
    setDraft(removeFlavour(draft, flavour))
    const { [flavourKey(flavour)]: _gone, ...rest } = trCards
    setTrCards(rest)
    setFlavour(undefined)
  }
  // Questions showing a flavour; for the default one, those of the concept that pick none.
  const flavourCountOf = (f: string | undefined) =>
    isNew
      ? 0
      : f === undefined
        ? uses.filter(
            (u) => !u.optionId && !project.activities[u.activityId]?.nodes[u.nodeId]?.flavour,
          ).length
        : flavourUses(project, key, existing, originOf(f)).length
  const flavourCount = flavourCountOf(flavour)
  // Translations: each flavour (undefined: the default texts) has its own, one per language
  // other than the default. The fields show the texts of the translation picked.
  const ofFlavour = (d: Designation, f: string | undefined) => designationFlavour(d) === f
  const translationsOf = (f: string | undefined) =>
    unique([
      ...(trCards[flavourKey(f)] ?? []),
      ...draft.designations
        .filter((d) => d.language !== lang && ofFlavour(d, f))
        .map((d) => d.language),
    ])
  const trGroups: (string | undefined)[] = [undefined, ...flavours]
  const trFirst = trGroups
    .map((f) => ({ flavour: f, lang: translationsOf(f)[0] }))
    .find((t): t is { flavour: string | undefined; lang: string } => t.lang !== undefined)
  const trCurrent =
    trPicked &&
    trGroups.includes(trPicked.flavour) &&
    translationsOf(trPicked.flavour).includes(trPicked.lang)
      ? trPicked
      : trFirst
  const trLang = trCurrent?.lang
  const trFlavour = trCurrent?.flavour
  const trIndex = (use: DesignationUse, l: string, f: string | undefined) =>
    draft.designations.findIndex(
      (d) =>
        d.language === l &&
        designationUse(d) === use &&
        (f === undefined
          ? isUnscoped(d)
          : designationFlavour(d) === f && designationInterventions(d).length === 0),
    )
  const trOwn = (use: DesignationUse): DisplayText => {
    const i = trLang === undefined ? -1 : trIndex(use, trLang, trFlavour)
    return i >= 0 ? designationText(draft.designations[i]!) : ''
  }
  const trPlain = (use: DesignationUse) => {
    const i = trLang === undefined ? -1 : trIndex(use, trLang, trFlavour)
    return i >= 0 ? draft.designations[i]!.value : ''
  }
  const setTrText = (use: DesignationUse, text: DisplayText) => {
    if (trLang === undefined) return
    const i = trFlavour === undefined ? -1 : trIndex(use, trLang, trFlavour)
    // A flavour's text keeps its row while emptied, as on the Flavours tab.
    if (i >= 0) updateAt(i, withDesignationText(draft.designations[i]!, text))
    else
      setDraft(
        withConceptText(draft, use, trLang, text, lang, trFlavour ? { flavour: trFlavour } : {}),
      )
  }
  // An empty field shows the default-language text it falls back to, or what it is for.
  const trFallback = (use: DesignationUse) =>
    conceptText(draft, use, lang, lang, trFlavour ? { flavour: trFlavour } : {}) ??
    (use === 'q-display' ? draft.display : undefined) ??
    (use === 'hint'
      ? 'Optional: a short note shown under the question'
      : use === 'help'
        ? 'Optional: more detail the health worker can open'
        : '')
  // Texts of the translation the fields do not show (for one intervention, or of another use).
  const trKept =
    trLang === undefined
      ? 0
      : draft.designations.filter(
          (d) =>
            d.language === trLang &&
            ofFlavour(d, trFlavour) &&
            (designationInterventions(d).length > 0 || designationUse(d) === undefined),
        ).length
  const previewOf = (f: string | undefined, l: string) => {
    const uses: DesignationUse[] =
      f === undefined ? ['q-display', 'display'] : ['q-display', 'hint', 'help']
    for (const use of uses) {
      const i = trIndex(use, l, f)
      if (i >= 0 && draft.designations[i]!.value.trim()) return toPlainText(draft.designations[i]!)
    }
    return ''
  }
  const setCards = (f: string | undefined, list: string[]) =>
    setTrCards({ ...trCards, [flavourKey(f)]: list })
  const addTranslation = (f: string | undefined) => {
    const taken = translationsOf(f)
    // The next project language this flavour has no texts in yet; otherwise the author types one.
    const next = project.languages.available.find((l) => l !== lang && !taken.includes(l)) ?? ''
    if (!taken.includes(next)) setCards(f, [...taken, next])
    setTrPicked({ flavour: f, lang: next })
  }
  const renameLanguage = (to: string) => {
    if (trLang === undefined || to === trLang) return
    // The default language, or one this flavour is already translated into, would merge two
    // sets of texts.
    const taken = translationsOf(trFlavour)
    if (to === lang || taken.includes(to)) return
    setCards(
      trFlavour,
      taken.map((l) => (l === trLang ? to : l)),
    )
    setDraft({
      ...draft,
      designations: draft.designations.map((d) =>
        d.language === trLang && ofFlavour(d, trFlavour) ? { ...d, language: to } : d,
      ),
    })
    setTrPicked({ flavour: trFlavour, lang: to })
  }
  const removeLanguage = () => {
    if (trLang === undefined) return
    setCards(
      trFlavour,
      translationsOf(trFlavour).filter((l) => l !== trLang),
    )
    setDraft({
      ...draft,
      designations: draft.designations.filter(
        (d) => !(d.language === trLang && ofFlavour(d, trFlavour)),
      ),
    })
    setTrPicked(undefined)
  }
  const updateAt = (index: number, d: Designation) =>
    setDraft({ ...draft, designations: draft.designations.map((x, i) => (i === index ? d : x)) })

  const save = () => {
    if (error || readOnly) return
    mutate((tx) => {
      const cs = existingCs ?? ensureDictionary(project, tx, system)
      // A flavour's emptied texts go: they say nothing, the default one shows.
      const designations = draft.designations.filter(
        (d) => designationFlavour(d) === undefined || d.value.trim() !== '',
      )
      const concept: Concept = { ...draft, designations, system: cs.url, code }
      const aliases = cleanAliases(draft.aliases ?? [])
      if (aliases.length > 0) concept.aliases = aliases
      else delete concept.aliases
      if (isRetrieval) concept.retrieval = retrieval
      else delete concept.retrieval
      tx.upsertConcept(cs.url, concept)
      // The questions showing a renamed flavour follow it.
      if (existing) carryFlavourRenames(tx, project, key, existing, renamed.current)
      const added = opening && flavours.find((f) => originOf(f) === opening.code)
      onSaved?.({ system: cs.url, code }, added ? { flavour: added } : {})
    })
    onClose()
  }

  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={cardRef}
        className="tricc-library-modal__card tricc-library-modal__card--wide tricc-concept-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="concept-dialog-title"
        data-testid="concept-dialog"
        data-over={pictureOver ? 'true' : undefined}
        onMouseDown={(event) => event.stopPropagation()}
        onDragOver={(event) => {
          if (!canWrite || !draggingFiles(event)) return
          event.preventDefault()
          setPictureOver(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setPictureOver(false)
        }}
        onDrop={(event) => {
          if (!canWrite || !draggingFiles(event)) return
          event.preventDefault()
          setPictureOver(false)
          // A picture dropped here goes first in the questionnaire text, in the draft.
          void addImages(imageFiles(event.dataTransfer.files).slice(0, 1)).then(([id]) => {
            if (id) setDraft((d) => withPictureFirst(d, id, lang))
          })
        }}
      >
        <h2 id="concept-dialog-title">
          {isNew
            ? isRetrieval
              ? 'New retrieval'
              : 'New concept'
            : (existing?.display ?? existing?.code)}
          {isParam && (
            <span className="tricc-badge" data-testid="concept-parameter-badge">
              {' '}
              Parameter
            </span>
          )}
        </h2>
        {isParam && (
          <p className="tricc-import-note" data-testid="concept-parameter-note">
            A parameter of{' '}
            {owner
              ? (resolve(project.activities[owner]?.title, lang, lang) ?? owner)
              : 'a page that no longer has it'}
            . Its type, options and default are edited in that page's settings; only its texts are
            edited here.{' '}
            {owner && onOpenActivity && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="concept-parameter-owner"
                onClick={() => {
                  onClose()
                  onOpenActivity(owner)
                }}
              >
                Open {resolve(project.activities[owner]?.title, lang, lang) ?? owner}
              </Button>
            )}
          </p>
        )}
        <form
          className="tricc-form-grid tricc-concept__body"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          {isNew && (
            <>
              <label htmlFor="concept-dictionary">Dictionary</label>
              <SimpleSelect
                id="concept-dictionary"
                testId="concept-dictionary"
                value={system}
                disabled={readOnly}
                onValueChange={setSystem}
                options={offered.map((d) => ({ value: d.url, label: dictionaryLabel(d) }))}
              />
            </>
          )}

          <label htmlFor="concept-code">Code</label>
          <div className="tricc-concept__flavour">
            <Input
              id="concept-code"
              data-testid="concept-code"
              value={draft.code}
              readOnly={!isNew}
              disabled={!isNew || readOnly}
              onChange={(e) => set({ code: e.target.value })}
            />
            {!isNew && !locked && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="concept-change-code"
                title="Rename this concept everywhere, split some of its uses off to a new code, or merge them into an existing concept. Unsaved edits here are discarded."
                onClick={() => setChangingCode(true)}
              >
                Change code…
              </Button>
            )}
          </div>
          {isNew && (
            <p className="tricc-concept__hint">
              The name expressions use for this value. Change code… in this window renames it later.
            </p>
          )}

          {wasFuzzy && (
            <>
              <label htmlFor="concept-fuzzy">Fuzzy</label>
              <span className="tricc-dictionary__filter">
                <input
                  id="concept-fuzzy"
                  type="checkbox"
                  data-testid="concept-fuzzy"
                  checked={Boolean(draft.fuzzy)}
                  disabled={readOnly}
                  onChange={(e) => set({ fuzzy: e.target.checked || undefined })}
                />
                Made from a generic name ending with _ in a drawing. Clear it once reviewed.
              </span>
            </>
          )}

          <label htmlFor="concept-display">Display name</label>
          <WrappingInput
            id="concept-display"
            data-testid="concept-display"
            value={draft.display ?? ''}
            disabled={readOnly}
            onChange={(e) => set({ display: e.target.value })}
          />
          <p className="tricc-concept__hint">
            A short name, shown in the dictionary, in lists and in expressions.
          </p>

          <Tabs
            className="tricc-concept__tabs"
            value={isRetrieval && tab === 'flavours' ? 'basic' : tab}
            onValueChange={(v) => setTab(v as ConceptTab)}
          >
            {/* The tab bar, with a rule under it across the dialog. */}
            <div className="tricc-concept__tabbar">
              <TabsList>
                <TabsTrigger value="basic" data-testid="concept-tab-basic">
                  Details
                </TabsTrigger>
                {!isRetrieval && (
                  <TabsTrigger value="flavours" data-testid="concept-tab-flavours">
                    Texts and flavours{flavours.length > 0 ? ` (${flavours.length + 1})` : ''}
                  </TabsTrigger>
                )}
                {translations && (
                  <TabsTrigger value="translations" data-testid="concept-tab-translations">
                    Translations
                  </TabsTrigger>
                )}
              </TabsList>
            </div>
            <TabsContent value="basic" className="tricc-form-grid">
              {!isRetrieval && (
                <>
                  <label htmlFor="concept-data-type">Data type</label>
                  <SimpleSelect
                    id="concept-data-type"
                    testId="concept-data-type"
                    value={draft.dataType ?? ''}
                    disabled={locked}
                    onValueChange={(v) => set({ dataType: v })}
                    options={[
                      { value: '', label: 'Not set' },
                      ...withCurrent(DATA_TYPES, draft.dataType).map((t) => ({
                        value: t,
                        label: t,
                      })),
                    ]}
                  />

                  <label htmlFor="concept-type">Concept type</label>
                  <SimpleSelect
                    id="concept-type"
                    testId="concept-type"
                    value={draft.conceptType ?? ''}
                    disabled={locked}
                    onValueChange={(v) => set({ conceptType: v })}
                    options={[
                      { value: '', label: 'Not set' },
                      ...withCurrent(conceptTypes, draft.conceptType).map((t) => ({
                        value: t,
                        label: t,
                      })),
                    ]}
                  />

                  <label htmlFor="concept-unit">Unit</label>
                  <UnitInput
                    id="concept-unit"
                    testId="concept-unit"
                    placeholder="For example kg, Cel or /min"
                    value={draft.unit ?? ''}
                    disabled={locked}
                    check={draft.dataType === 'quantity'}
                    onChange={(unit) => set({ unit })}
                  />
                </>
              )}
              <label htmlFor="concept-definition">Definition</label>
              <Textarea
                id="concept-definition"
                data-testid="concept-definition"
                rows={3}
                placeholder="What this concept means, for other authors and for translators"

                value={draft.definition ?? ''}
                disabled={locked}
                onChange={(e) => set({ definition: e.target.value })}
              />

              {isRetrieval ? (
                <RetrievalFields
                  project={project}
                  value={retrieval}
                  disabled={readOnly}
                  onChange={(next) => setDraft({ ...draft, retrieval: next })}
                />
              ) : (
                <>
                  <h4 className="tricc-concept__section">Where the value is stored</h4>
                  <label htmlFor="concept-target-resource">Resource</label>
                  <Input
                    id="concept-target-resource"
                    data-testid="concept-target-resource"
                    placeholder="For example Observation"
                    value={draft.targetResource ?? ''}
                    disabled={locked}
                    onChange={(e) => set({ targetResource: e.target.value })}
                  />
                  <label htmlFor="concept-target-path">Path</label>
                  <Input
                    id="concept-target-path"
                    data-testid="concept-target-path"
                    placeholder="For example Observation.valueQuantity"
                    value={draft.targetPath ?? ''}
                    disabled={locked}
                    onChange={(e) => set({ targetPath: e.target.value })}
                  />
                  <h4 className="tricc-concept__section">Aliases</h4>
                  <p className="tricc-concept__intro">
                    Other codes for this concept: the same, broader or narrower, in a dictionary of
                    the project or another terminology. Flows keep using the main code.
                  </p>
                  <AliasesField
                    project={project}
                    ownSystem={isNew ? system : key.system}
                    self={code || 'this concept'}
                    value={draft.aliases ?? []}
                    disabled={locked}
                    onChange={(aliases) => setDraft({ ...draft, aliases })}
                  />
                </>
              )}
            </TabsContent>
            {!isRetrieval && (
              <TabsContent value="flavours" className="tricc-flavour-pane">
                <div
                  role="tablist"
                  aria-orientation="vertical"
                  aria-label="Flavours"
                  className="tricc-flavour-list"
                  data-testid="concept-flavour"
                  data-value={flavour ?? ''}
                >
                  {!readOnly && (
                    <button
                      type="button"
                      className="tricc-flavour-list__new"
                      data-testid="concept-flavour-add"
                      title="Another wording of this concept, with its own questionnaire text, hint and help, for a question to pick"
                      onClick={addFlavour}
                    >
                      + New flavour
                    </button>
                  )}
                  {[undefined, ...flavours].map((f, n) => {
                    const text = conceptText(
                      draft,
                      'q-display',
                      lang,
                      lang,
                      f ? { flavour: f } : {},
                    )
                    return (
                      <button
                        key={f === undefined ? ':default' : n - 1}
                        type="button"
                        role="tab"
                        aria-selected={flavour === f}
                        className="tricc-flavour-list__tab"
                        data-testid={
                          f === undefined
                            ? 'concept-flavour-tab-default'
                            : `concept-flavour-tab-${n - 1}`
                        }
                        title={text}
                        onClick={() => setFlavour(f)}
                      >
                        <span className="tricc-flavour-list__name">
                          {f === undefined ? 'Default' : f || '(no name)'}
                        </span>
                        <span className="tricc-flavour-list__text">{text || '—'}</span>
                      </button>
                    )
                  })}
                </div>
                <div role="tabpanel" className="tricc-form-grid tricc-flavour-detail">
                  <h4 className="tricc-concept__section">
                    {flavour === undefined ? (
                      'Default texts'
                    ) : (
                      <>
                        Texts of the flavour <q>{flavour || '(no name)'}</q>
                      </>
                    )}
                  </h4>
                  {flavour === undefined ? (
                    <p className="tricc-concept__hint">
                      Shown by every question of this concept that picks no flavour.
                    </p>
                  ) : (
                    <>
                      <label htmlFor="concept-flavour-name">Flavour name</label>
                      <div className="tricc-concept__flavour">
                        <Input
                          id="concept-flavour-name"
                          data-testid="concept-flavour-name"
                          value={flavour}
                          disabled={readOnly}
                          onChange={(e) => renameSelected(e.target.value)}
                        />
                        {!readOnly && (
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            className="text-destructive"
                            data-testid="concept-flavour-remove"
                            title={
                              flavourCount
                                ? 'Those questions show the default texts until another flavour is picked.'
                                : undefined
                            }
                            onClick={removeSelected}
                          >
                            Remove flavour
                          </Button>
                        )}
                      </div>
                      <p className="tricc-concept__hint" data-testid="concept-flavour-uses">
                        {flavourCount === 0
                          ? 'No question shows it yet.'
                          : `Shown by ${flavourCount} question${flavourCount === 1 ? '' : 's'}.`}{' '}
                        Lowercase letters, digits and _. An empty field shows the default text.
                      </p>
                    </>
                  )}
                  <RichTextField
                    key={`q-${flavour === undefined ? '' : originOf(flavour)}`}
                    id="concept-q-display"
                    testId="concept-q-display"
                    label="Questionnaire text"
                    value={ownText('q-display')}
                    placeholder={fallback('q-display')}
                    disabled={readOnly}
                    onChange={(t) => setText('q-display', t)}
                  />
                  <RichTextField
                    key={`h-${flavour === undefined ? '' : originOf(flavour)}`}
                    id="concept-hint"
                    testId="concept-hint"
                    label="Hint"
                    value={ownText('hint')}
                    placeholder={fallback('hint')}
                    disabled={readOnly}
                    onChange={(t) => setText('hint', t)}
                  />
                  <RichTextField
                    key={`p-${flavour === undefined ? '' : originOf(flavour)}`}
                    id="concept-help"
                    testId="concept-help"
                    label="Help"
                    value={ownText('help')}
                    placeholder={fallback('help')}
                    disabled={readOnly}
                    onChange={(t) => setText('help', t)}
                  />
                </div>
              </TabsContent>
            )}
            {translations && (
              <TabsContent value="translations" className="tricc-flavour-pane">
                <div
                  role="tablist"
                  aria-orientation="vertical"
                  aria-label="Translations"
                  className="tricc-flavour-list"
                  data-testid="concept-languages"
                  data-value={trLang ?? ''}
                  data-flavour={trFlavour ?? ''}
                >
                  {trGroups.map((f) => {
                    const langs = translationsOf(f)
                    const id = f === undefined ? '' : `-${f}`
                    return (
                      <div
                        key={flavourKey(f)}
                        role="group"
                        aria-label={f === undefined ? 'Default texts' : `Flavour ${f}`}
                        className="tricc-translation-group"
                        data-testid={`concept-translations${f === undefined ? '-default' : id}`}
                      >
                        <div className="tricc-translation-group__head">
                          <span className="tricc-translation-group__name">
                            {f === undefined ? 'Default texts' : f || '(no name)'}
                          </span>
                          <span className="tricc-translation-group__count">
                            {langs.length === 0
                              ? 'Not translated'
                              : langs.length === 1
                                ? '1 translation'
                                : `${langs.length} translations`}
                          </span>
                        </div>
                        {langs.map((l, n) => {
                          const text = previewOf(f, l)
                          const name = languageName(l, lang)
                          return (
                            <button
                              key={n}
                              type="button"
                              role="tab"
                              aria-selected={trFlavour === f && trLang === l}
                              className="tricc-flavour-list__tab"
                              data-testid={`concept-language-tab${id}-${l || n}`}
                              title={text}
                              onClick={() => setTrPicked({ flavour: f, lang: l })}
                            >
                              <span className="tricc-flavour-list__name">
                                {l ? (name ? `${name} (${l})` : l) : '(no language)'}
                              </span>
                              <span className="tricc-flavour-list__text">{text || '—'}</span>
                            </button>
                          )
                        })}
                        {!readOnly && (
                          <button
                            type="button"
                            className="tricc-flavour-list__new"
                            data-testid={`concept-language-add${id}`}
                            title={
                              f === undefined
                                ? 'The default texts of this concept in another language'
                                : `The texts of the flavour ${f} in another language`
                            }
                            onClick={() => addTranslation(f)}
                          >
                            + Add translation
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                <div role="tabpanel" className="tricc-form-grid tricc-flavour-detail">
                  {trLang === undefined ? (
                    <>
                      <h4 className="tricc-concept__section">Translations</h4>
                      <p className="tricc-concept__hint" data-testid="concept-languages-empty">
                        Texts in other languages, for the default texts and for each flavour. A
                        question shows them instead of its texts in the default language.
                        {!readOnly && ' Add a translation to translate this concept.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <h4 className="tricc-concept__section">
                        {trFlavour === undefined ? (
                          'Default texts'
                        ) : (
                          <>
                            Flavour <q>{trFlavour}</q>
                          </>
                        )}{' '}
                        in {languageName(trLang, lang) ?? (trLang || 'a new language')}
                      </h4>
                      <p className="tricc-concept__hint">
                        {trFlavour === undefined
                          ? 'Shown by the questions of this concept that pick no flavour.'
                          : `Shown by the questions that pick the flavour ${trFlavour}.`}{' '}
                        An empty field shows the {trFlavour === undefined ? 'default' : 'flavour’s'}{' '}
                        text, in {lang}.
                      </p>
                      <datalist id="concept-languages-list">
                        {project.languages.available
                          .filter((l) => l !== lang)
                          .map((l) => (
                            <option key={l} value={l} />
                          ))}
                      </datalist>
                      <label htmlFor="concept-language-code">Language</label>
                      <div className="tricc-concept__flavour">
                        <Input
                          id="concept-language-code"
                          data-testid="concept-language-code"
                          placeholder="fr"
                          list="concept-languages-list"
                          value={trLang}
                          disabled={readOnly}
                          onChange={(e) => renameLanguage(e.target.value.trim())}
                        />
                        {!readOnly && (
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            className="text-destructive"
                            data-testid="concept-language-remove"
                            title={
                              trFlavour === undefined
                                ? 'Removes the default texts of this concept in this language'
                                : `Removes the texts of the flavour ${trFlavour} in this language`
                            }
                            onClick={removeLanguage}
                          >
                            Remove translation
                          </Button>
                        )}
                      </div>
                      {trFlavour === undefined && (
                        <>
                          <label htmlFor="concept-language-display">Display</label>
                          <Input
                            id="concept-language-display"
                            data-testid="concept-language-display"
                            value={trPlain('display')}
                            placeholder={draft.display ?? ''}
                            disabled={readOnly}
                            onChange={(e) => setTrText('display', e.target.value)}
                          />
                        </>
                      )}
                      {RICH.map((use) => (
                        <RichTextField
                          key={`${use}-${trLang}-${trFlavour ?? ''}`}
                          id={`concept-language-${use}`}
                          testId={`concept-language-${use}`}
                          label={USE_LABELS[use]}
                          value={trOwn(use)}
                          placeholder={trFallback(use)}
                          disabled={readOnly}
                          onChange={(t) => setTrText(use, t)}
                        />
                      ))}
                      {trKept > 0 && (
                        <p className="tricc-concept__hint" data-testid="concept-language-kept">
                          {trKept === 1
                            ? 'One other text of this translation (for a single intervention) is kept as it is.'
                            : `${trKept} other texts of this translation (for a single intervention) are kept as they are.`}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </TabsContent>
            )}
          </Tabs>

          {!isNew && (
            <>
              <h3>Used by</h3>
              {retrievalUses.length > 0 && (
                <ul data-testid="retrieval-uses">
                  {retrievalUses.map((u, index) => {
                    const activity = u.activityId ? project.activities[u.activityId] : undefined
                    const node = u.nodeId ? activity?.nodes[u.nodeId] : undefined
                    const iv = u.interventionId
                      ? project.interventions.find((i) => i.id === u.interventionId)
                      : undefined
                    const where = iv
                      ? `Intervention ${resolve(iv.title, lang, lang) ?? iv.id}`
                      : `${resolve(activity?.title, lang, lang) ?? u.activityId} — ${
                          node?.name ?? u.nodeId ?? 'applicability'
                        }`
                    return (
                      <li key={index}>
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto whitespace-normal p-0 text-left"
                          type="button"
                          data-testid={`retrieval-use-${index}`}
                          disabled={!onOpenNode || !u.activityId || !u.nodeId}
                          onClick={() => {
                            onClose()
                            onOpenNode?.(u.activityId!, u.nodeId!)
                          }}
                        >
                          {where} ({u.field})
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {used === 0 ? (
                <p data-testid="concept-unused">
                  {isRetrieval
                    ? 'No expression uses this retrieval yet, so no form loads it.'
                    : 'No question uses this concept yet.'}
                </p>
              ) : uses.length === 0 ? null : (
                <ul data-testid="concept-uses">
                  {uses.map((u) => {
                    const activity = project.activities[u.activityId]
                    const node = activity?.nodes[u.nodeId]
                    return (
                      <li key={`${u.activityId}-${u.nodeId}-${u.optionId ?? ''}`}>
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto whitespace-normal p-0 text-left"
                          type="button"
                          data-testid={`concept-use-${u.activityId}-${u.nodeId}`}
                          disabled={!onOpenNode}
                          onClick={() => {
                            onClose()
                            onOpenNode?.(u.activityId, u.nodeId)
                          }}
                        >
                          {resolve(activity?.title, lang, lang) ?? u.activityId} —{' '}
                          {node?.name ?? u.nodeId}
                          {u.optionId ? ' (answer)' : ''}
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}

          {error && !readOnly && (
            <p className="tricc-import-note" data-testid="concept-dialog-error">
              {error}
            </p>
          )}
          <div className="tricc-library-modal__actions">
            {!isNew && canWrite && !isParam && (
              <Button
                variant="destructive"
                size="sm"
                type="button"
                data-testid="concept-delete"
                disabled={used > 0}
                title={
                  used > 0 ? `Used by ${used}. Remove those uses first.` : 'Delete this concept'
                }
                onClick={() => {
                  mutate((tx) => tx.removeConcept(key.system, key.code))
                  onClose()
                }}
              >
                Delete
              </Button>
            )}
            {canWrite && (
              <Button
                size="sm"
                type="submit"
                data-testid="concept-dialog-save"
                disabled={Boolean(error)}
              >
                Save
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid="concept-dialog-cancel"
              onClick={onClose}
            >
              {canWrite ? 'Cancel' : 'Close'}
            </Button>
          </div>
        </form>
        {changingCode && (
          <ChangeCodeDialog
            conceptKey={key}
            onClose={() => setChangingCode(false)}
            // The concept window was opened on the old code: it closes after the change.
            onChanged={onClose}
          />
        )}
      </div>
    </div>,
    document.body,
  )
}

/** A flavour as a key of the Translations tab's cards: `''` is the default texts. */
function flavourKey(f: string | undefined): string {
  return f === undefined ? '' : `#${f}`
}

function withCurrent(list: readonly string[], current: string | undefined): string[] {
  return current && !list.some((t) => t.toLowerCase() === current.toLowerCase())
    ? [...list, current]
    : [...list]
}

/** A dictionary as the author sees it: its id, with what it is for. */
export function dictionaryLabel(d: {
  id: string
  kind: 'default' | 'calculate' | 'retrieve' | 'other'
}): string {
  if (d.kind === 'default') return `${d.id} (default)`
  if (d.kind === 'calculate') return `${d.id} (calculations and diagnoses)`
  if (d.kind === 'retrieve') return `${d.id} (retrievals)`
  return d.id
}

/** The page declaring the parameter whose concept has this code. */
function paramOwner(project: Project, code: string): string | undefined {
  for (const id of Object.keys(project.activities).sort()) {
    const activity = project.activities[id]!
    if ((activity.params ?? []).some((p) => paramConceptCode(activity, p.name) === code)) return id
  }
  return undefined
}

/** The concept with a new flavour, its questionnaire text in `lang` set to `text`. */
function withFlavourRow(concept: Concept, lang: string, code: string, text: DisplayText): Concept {
  const row = withDesignationText(
    {
      language: lang,
      use: { ...DESIGNATION_USES['q-display'] },
      value: '',
      extension: flavourScopeExtension(code),
    },
    text,
  )
  return { ...concept, designations: [...concept.designations, row] }
}
