import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const src = path.dirname(fileURLToPath(import.meta.url))

/**
 * The modules a file loads at run time: static `import` / `export … from`, except `import type`
 * and `export type` (the only forms `verbatimModuleSyntax` erases). Dynamic `import()` is lazy
 * and not followed.
 */
function runtimeImports(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022)
  const out: string[] = []
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly)
      out.push((s.moduleSpecifier as ts.StringLiteral).text)
    if (ts.isExportDeclaration(s) && s.moduleSpecifier && !s.isTypeOnly)
      out.push((s.moduleSpecifier as ts.StringLiteral).text)
  }
  return out
}

/** One chain from `entry` to each import `forbidden` accepts (a package name or a `src/` path). */
function chainsTo(entry: string, forbidden: (id: string) => boolean): string[] {
  const chains: string[] = []
  const seen = new Set<string>()
  const walk = (file: string, chain: string[]) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const spec of runtimeImports(file)) {
      if (!spec.startsWith('.')) {
        if (forbidden(spec)) chains.push([...chain, spec].join(' -> '))
        continue
      }
      const target = path.resolve(path.dirname(file), spec).replace(/\.js$/, '.ts')
      const id = path.relative(src, target)
      if (forbidden(id)) chains.push([...chain, id].join(' -> '))
      else if (target.endsWith('.ts')) walk(target, [...chain, id])
    }
  }
  walk(path.join(src, entry), [entry])
  return chains
}

/** ANTLR: the runtime, the generated parsers and the modules built on them. */
const ANTLR = (id: string) =>
  id === 'antlr4' ||
  id.startsWith(`lang${path.sep}generated${path.sep}`) ||
  ['feel.ts', 'cql.ts', 'index.ts'].some((f) => id === path.join('lang', f))

describe('the main entry (#93)', () => {
  it('loads no ANTLR: the parsers are in @tricc/core/lang only', () => {
    expect(chainsTo('index.ts', ANTLR)).toEqual([])
  })

  it('@tricc/core/lang does load ANTLR (the check sees it)', () => {
    expect(chainsTo(path.join('lang', 'index.ts'), (id) => id === 'antlr4')).not.toEqual([])
  })
})
