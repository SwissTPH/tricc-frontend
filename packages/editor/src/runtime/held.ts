import { useEffect } from 'react'
import { isChangeHeld } from '@tricc/core'

/**
 * Held changes (feature/20261223-offline-building-blocks.md §1 D). When the host holds a change
 * (`ProjectDocumentOptions.hold`), `transact` throws `ChangeHeldError` and the host asks the
 * author how to work. That is not an error: where the editor runs an action it is dropped, and
 * nothing is shown.
 */

/** Runs `fn`; a held change is dropped, any other error goes on. */
export function unlessHeld<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (error) {
    if (isChangeHeld(error)) return undefined
    throw error
  }
}

/**
 * While mounted, a held change thrown from an event handler, a canvas callback or a promise does
 * not reach the page as an uncaught error. Everything else still does.
 */
export function useIgnoreHeldChanges(): void {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (isChangeHeld(event.error)) event.preventDefault()
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isChangeHeld(event.reason)) event.preventDefault()
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])
}
