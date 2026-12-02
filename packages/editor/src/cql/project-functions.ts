import { createContext, useContext } from 'react'
import {
  calculateCodeSystem,
  projectFunctions,
  type FunctionParam,
  type Project,
  type ProjectFunction,
} from '@tricc/core'

/**
 * The project's functions as the CQL editor offers and shows them
 * (feature/20261201-calculate-functions.md §3): next to the catalogue functions, labelled with
 * the calculate concept of the same code.
 */
export interface CallableFunction {
  code: string
  /** The calculate concept's display, else the code. */
  label: string
  help: string
  params: FunctionParam[]
  fn: ProjectFunction
}

export function callableFunctions(
  project: Project,
  exclude: readonly string[] = [],
): CallableFunction[] {
  const labels = calculateCodeSystem(project)
  const skip = new Set(exclude.map((e) => e.toLowerCase()))
  return projectFunctions(project)
    .filter((fn) => !skip.has(fn.code.toLowerCase()))
    .map((fn) => ({
      code: fn.code,
      label: labels?.concepts[fn.code]?.display || fn.code,
      help:
        fn.description ??
        `Project function (${fn.params.map((p) => p.name).join(', ')})${fn.returns ? ` → ${fn.returns}` : ''}.`,
      params: fn.params,
      fn,
    }))
}

/** The function of a call name (exact, then case-insensitive). */
export function callableOf(
  functions: readonly CallableFunction[] | undefined,
  name: string,
): CallableFunction | undefined {
  if (!functions) return undefined
  return (
    functions.find((f) => f.code === name) ??
    functions.find((f) => f.code.toLowerCase() === name.toLowerCase())
  )
}

/** Open a function's page; the workspace provides it (`ProjectWorkspace`). */
export const OpenFunctionContext = createContext<((code: string) => void) | undefined>(undefined)

export const useOpenFunction = () => useContext(OpenFunctionContext)

/**
 * Open a decision table in Logic › Tables; the workspace provides it (`ProjectWorkspace`).
 * A decision-table call links to its table like a function call to its function.
 */
export const OpenTableContext = createContext<((id: string) => void) | undefined>(undefined)

export const useOpenTable = () => useContext(OpenTableContext)
