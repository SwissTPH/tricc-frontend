/**
 * @tricc/core — the guideline model, the collaborative document, the file format,
 * authoring validation, terminology, and every environment port.
 *
 * Framework-free by construction: nothing here imports React.
 */

// Model
export * from './model/types.js'
export * from './model/activity-kind.js'
export * from './model/dangling.js'
export * from './model/sequence-paths.js'
export * from './model/labels.js'
export * from './model/links.js'
export * from './model/create-task.js'
export * from './model/event-start.js'
export * from './model/show-as.js'

// Format
export * from './format/schema/index.js'
export { COMMENT_COLORS } from './format/schema/discussion.js'
export * from './format/codec.js'
export {
  readProject,
  writeProject,
  writeChanged,
  createProject,
  createActivity,
  createProcessActivity,
  createBlock,
  pagePath,
  FileCache,
  FormatVersionError,
  toYaml,
  fromYaml,
  toJson,
  fromJson,
  type ProjectFiles,
  type FileContent,
  type ReadResult,
  isBinaryPath,
  fileText,
  fileBytes,
  sameContent,
  mergeImages,
} from './format/serialize/index.js'
export {
  anchorFromParam,
  anchorKey,
  anchorKindName,
  anchorLabel,
  anchorToParam,
  resolveAnchor,
} from './discussion/anchor.js'
export { DEFAULT_DISCUSSION_LABELS } from './discussion/labels.js'
export { parseCommentText, type TextPart } from './discussion/text.js'
export { attentionFor, type AttentionTarget } from './discussion/attention.js'
export {
  DerivedNotifications,
  memoryReadState,
  type ReadStateStore,
} from './notifications/derived.js'
export {
  decisionLog,
  decisionLogCsv,
  decisionLogMarkdown,
  type DecisionRow,
} from './discussion/decision-log.js'
export { LocalDiscussions, oneCategory, type DiscussionPort } from './discussion/port.js'
export {
  readRepository,
  repositoryOfTriccYaml,
  setTriccYamlRepository,
} from './format/serialize/tricc-yaml.js'
export {
  toArchive,
  fromArchive,
  normalizeImport,
  stripCommonRoot,
  ARCHIVE_EXTENSION,
} from './format/archive.js'
export { readActivityFile, type ParsedActivity } from './format/import-activity.js'
export {
  MIGRATIONS,
  compareVersions,
  parseVersion,
  type Migration,
} from './format/migrations/index.js'

// Parameters and building blocks
export * from './params/index.js'

// Document
export {
  ProjectDocument,
  CapabilityError,
  ALL_CAPABILITIES,
  READ_ONLY_CAPABILITIES,
  REVIEW_CAPABILITIES,
  type ProjectDocumentOptions,
  type Unsubscribe,
} from './document/doc.js'
export { ChangeHeldError, isChangeHeld } from './document/errors.js'
export { Mutations } from './document/mutations/index.js'
export { UndoController } from './document/undo.js'
export { LOCAL_ORIGIN } from './document/codec.js'

// Element changes and the audit log (feature/20261213-audit-log.md)
export * from './changes/index.js'
export * from './audit/index.js'
export * from './proposal/index.js'

// Validation
export * from './validate/index.js'
export * from './decision-table/index.js'
export * from './lang/call-binding.js'
export * from './units/ucum.js'
export * from './units/quantities.js'

// Terminology
export * from './terminology/index.js'
export * from './text/index.js'

// Ports and runtime
export * from './ports/index.js'
export * from './capabilities/index.js'
export {
  TriccRuntime,
  createTriccRuntime,
  type TriccRuntimeConfig,
  type OpenProject,
  type CapabilityRegistryFactory,
} from './runtime.js'

// Intervention segments and dispatch (feature/20261224-segments-and-dispatch.md)
export * from './segments/segments.js'
export * from './segments/processes.js'
export * from './segments/dispatch.js'

// The pinned @tricc/lang version (light: no parser), for the Outputs tab's W_CAPABILITY_LANG
export { LANG_VERSION } from './lang/version.js'
// The messages shared with tricc_oo (`@tricc/lang` `errors.json`, light: no parser)
export * from './lang/messages.js'
// Its English texts: function docs, capability features and contexts, output descriptions
export * from './lang/texts.js'
