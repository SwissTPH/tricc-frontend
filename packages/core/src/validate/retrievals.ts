import type { Project } from '../model/types.js'
import { calculateCodeSystem, retrieveCodeSystem } from '../terminology/dictionaries.js'
import { projectRetrievals } from '../terminology/retrieval-library.js'
import {
  RETRIEVAL_CODE,
  contextUsesPeriod,
  effectiveFunction,
  functionReadsProblem,
  isIsoPeriod,
  projectExpressions,
  retrievalFunction,
  retrievalRefs,
  isRetrievalCode,
} from '../terminology/retrieval.js'
import { lookupConcept } from '../terminology/usage.js'
import { issue, type Issue } from './types.js'

/** The retrieval dictionary and its references (feature/20261109-project-retrievals.md §7). */
export function validateRetrievals(project: Project): Issue[] {
  const issues: Issue[] = []
  const cs = retrieveCodeSystem(project)
  const all = projectRetrievals(project)
  const codes = new Set(all.map((r) => r.code))
  const calc = calculateCodeSystem(project)

  for (const site of projectExpressions(project)) {
    for (const code of retrievalRefs(site.text)) {
      if (codes.has(code)) continue
      issues.push(
        issue(
          'retrieval.unknown',
          'error',
          `"${code}" is not a retrieval of the project, so the form has no value for it. Add it on the Logic tab or correct the reference.`,
          {
            ...(site.activityId ? { activityId: site.activityId } : {}),
            ...(site.nodeId ? { nodeId: site.nodeId } : {}),
            ...(site.edgeId ? { edgeId: site.edgeId } : {}),
            ...(site.interventionId ? { interventionId: site.interventionId } : {}),
            field: site.field,
          },
        ),
      )
    }
  }

  for (const other of Object.values(project.codeSystems)) {
    if (other === cs) continue
    for (const code of other.conceptOrder) {
      if (!isRetrievalCode(code)) continue
      // The label of a library retrieval is a calculate concept with its code.
      if (other === calc && all.some((r) => r.code === code && r.source === 'library')) continue
      issues.push(
        issue(
          'retrieval.code-outside',
          'error',
          `"${code}" starts with #, which is kept for retrievals. Rename the concept, or move it to the retrieval dictionary.`,
          { conceptCode: code, codeSystem: other.url, field: 'code' },
        ),
      )
    }
  }
  const used = new Set(projectExpressions(project).flatMap((s) => retrievalRefs(s.text)))
  for (const pr of all) {
    const code = pr.code
    const at =
      pr.source === 'library'
        ? { library: pr.library!, conceptCode: code }
        : { conceptCode: code, codeSystem: cs!.url }
    for (const p of pr.problems) issues.push(issue(p.code, 'error', p.message, at))
    const concept = pr.source === 'dictionary' ? cs!.concepts[code] : undefined
    const r = pr.source === 'library' ? pr.retrieval : concept?.retrieval
    if (!RETRIEVAL_CODE.test(code)) {
      issues.push(
        issue(
          'retrieval.code',
          'error',
          `"${code}" is not a retrieval code. A retrieval code is # followed by lowercase letters, digits and _, like #age_months.`,
          { ...at, field: 'code' },
        ),
      )
    }
    if (!r) {
      issues.push(
        issue(
          'retrieval.missing-definition',
          'error',
          `"${code}" does not say what it reads. Choose where it reads from.`,
          { ...at, field: 'context' },
        ),
      )
      continue
    }
    if (r.context === 'custom') {
      if (!r.expressions?.some((e) => e.expression.trim())) {
        issues.push(
          issue(
            'retrieval.custom-expression',
            'error',
            `"${code}" is a custom retrieval with no expression, so no export can read it. Write at least one expression.`,
            { ...at, field: 'expressions' },
          ),
        )
      }
    } else {
      const f = effectiveFunction(r)
      if (r.function !== undefined && (!f || !f.contexts.includes(r.context))) {
        issues.push(
          issue(
            'retrieval.function',
            'error',
            `"${retrievalFunction(r.function)?.label ?? r.function}" cannot read from ${r.context}. Choose a function for this context.`,
            { ...at, field: 'function' },
          ),
        )
      } else if (f?.needsSource && !r.reads) {
        issues.push(
          issue(
            'retrieval.reads-missing',
            'error',
            `"${code}" reads a recorded value but does not say which concept. Choose the concept it reads.`,
            { ...at, field: 'reads' },
          ),
        )
      } else if (f && r.reads && lookupConcept(project, r.reads)) {
        // the engine rejects it (check_reads_resource); an unknown concept is reported below
        const problem = functionReadsProblem(f.code, lookupConcept(project, r.reads))
        if (problem) {
          issues.push(
            issue(
              'retrieval.reads-not-drug',
              'error',
              `"${code}" reads "${r.reads.code}" with "${f.label}". ${problem}`,
              { ...at, field: 'function' },
            ),
          )
        }
      }
    }
    if (r.reads && !lookupConcept(project, r.reads)) {
      issues.push(
        issue(
          'retrieval.reads-unknown',
          'error',
          `"${code}" reads "${r.reads.code}", which is not in the project's dictionaries. Choose an existing concept.`,
          { ...at, field: 'reads' },
        ),
      )
    }
    if (r.period !== undefined) {
      if (!isIsoPeriod(r.period)) {
        issues.push(
          issue(
            'retrieval.period',
            'warning',
            `The period "${r.period}" is not an ISO-8601 period. Write it like P30D (30 days) or P6M (6 months).`,
            { ...at, field: 'period' },
          ),
        )
      } else if (!contextUsesPeriod(r.context)) {
        issues.push(
          issue(
            'retrieval.period-ignored',
            'warning',
            `A period has no effect when reading from ${r.context}; it is ignored. Remove it.`,
            { ...at, field: 'period' },
          ),
        )
      }
    }
    if (!used.has(code)) {
      issues.push(
        issue(
          'retrieval.unused',
          'info',
          `"${code}" is not used by any expression, so no form loads it.`,
          at,
        ),
      )
    }
  }
  return issues
}
