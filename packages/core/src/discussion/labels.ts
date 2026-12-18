import type { DiscussionLabel } from '../model/types.js'

/**
 * The categories a new project offers. A discussion carries one of them. Comment and Note are
 * for others to read: they ask nothing and need no answer.
 */
export const DEFAULT_DISCUSSION_LABELS: DiscussionLabel[] = [
  { id: 'question', name: 'Question', color: 'blue' },
  { id: 'decision', name: 'Decision', color: 'green' },
  { id: 'clinical-review', name: 'Clinical review', color: 'pink' },
  { id: 'translation', name: 'Translation', color: 'yellow' },
  { id: 'problem', name: 'Problem', color: 'grey' },
  { id: 'comment', name: 'Comment', color: 'blue' },
  { id: 'note', name: 'Note', color: 'yellow' },
]
