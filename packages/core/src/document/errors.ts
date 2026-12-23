import type { Capability } from '../ports/identity.js'

/** Thrown when a mutation needs a capability the session does not have. */
export class CapabilityError extends Error {
  constructor(readonly required: Capability) {
    super(`this action requires the "${required}" capability`)
    this.name = 'CapabilityError'
  }
}

/**
 * Thrown by `transact` (and undo) when the host holds changes back until the author says how to
 * work, e.g. offline: work in a proposal, reconnect or read only
 * (feature/20261223-offline-building-blocks.md §1 B). Nothing was applied. Not an error to show:
 * the host's question is the answer.
 */
export class ChangeHeldError extends Error {
  constructor() {
    super('the change is held until you choose how to work')
    this.name = 'ChangeHeldError'
  }
}

/** Whether `error` is a held change, also when it comes from another copy of this package. */
export function isChangeHeld(error: unknown): error is ChangeHeldError {
  return (
    error instanceof ChangeHeldError || (error instanceof Error && error.name === 'ChangeHeldError')
  )
}
