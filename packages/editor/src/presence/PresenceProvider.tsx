import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  mergePresence,
  participantColour,
  readPresence,
  type CollaborationSession,
  type Participant,
  type Presence,
} from '@tricc/core'

/**
 * Live presence (feature/20261217-live-presence.md): the other people in the project and where
 * they are, and a writer for where this person is. A host with live sessions (the hosted
 * platform) wraps the workspace with it; without it the hooks show nobody and write nothing.
 */

/** At most one presence message per this many milliseconds (≤ 20 per second while moving). */
export const PRESENCE_THROTTLE_MS = 50

/** A person as the editor draws them: a colour always set, presence checked. */
export interface Peer extends Participant {
  colour: string
}

type Write = (patch: Partial<Presence>) => void

interface PresenceStore {
  subscribe: (cb: () => void) => () => void
  peers: () => Peer[]
  write: Write
  dispose: () => void
}

const NO_PEERS: Peer[] = []
const noop: Write = () => undefined

const PresenceContext = createContext<PresenceStore | null>(null)

/**
 * Writes at most once per `ms`: the first patch goes at once, the ones that follow within the
 * window are merged and sent together when it ends (the trailing call is kept, so the last
 * pointer position always arrives).
 */
export function throttledWriter(
  write: Write,
  ms = PRESENCE_THROTTLE_MS,
  now: () => number = () => Date.now(),
): { write: Write; flush: () => void; cancel: () => void } {
  let last = -Infinity
  let pending: Partial<Presence> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!pending) return
    const patch = pending
    pending = undefined
    last = now()
    write(patch)
  }
  return {
    write: (patch) => {
      // Merge, keeping keys given as undefined: they clear the field on the other side.
      pending = { ...pending, ...patch }
      const wait = last + ms - now()
      if (wait <= 0) flush()
      else timer ??= setTimeout(flush, wait)
    },
    flush,
    cancel: () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      pending = undefined
    },
  }
}

/** The participants of a session, checked as untrusted input, with a colour each. */
export function peersOf(session: CollaborationSession): Peer[] {
  const peers: Peer[] = []
  for (const p of session.participants()) {
    if (!p || typeof p.id !== 'string' || typeof p.displayName !== 'string') continue
    const presence = readPresence(p.presence)
    peers.push({
      id: p.id,
      displayName: p.displayName,
      colour: participantColour(p),
      ...(presence ? { presence } : {}),
    })
  }
  return peers
}

function createStore(session: CollaborationSession): PresenceStore {
  let snapshot = peersOf(session)
  const listeners = new Set<() => void>()
  const changed = () => {
    snapshot = peersOf(session)
    for (const l of [...listeners]) l()
  }
  // Listen to the session while someone listens here, not for the store's whole life: React's
  // StrictMode runs effects twice, and a store cleaned up in between must still follow changes.
  let off: (() => void) | undefined
  // What this person last sent, so a patch that changes nothing is not sent again.
  let mine: Presence = {}
  const throttle = session.setPresence
    ? throttledWriter((patch) => session.setPresence?.(patch))
    : undefined
  return {
    subscribe: (cb) => {
      listeners.add(cb)
      if (!off) {
        off = session.onParticipantsChange(changed)
        // Whatever changed before this subscription is read now.
        snapshot = peersOf(session)
      }
      return () => {
        listeners.delete(cb)
        if (listeners.size === 0) {
          off?.()
          off = undefined
        }
      }
    },
    peers: () => snapshot,
    write: throttle
      ? (patch) => {
          const next = mergePresence(mine, patch)
          if (JSON.stringify(next) === JSON.stringify(mine)) return
          mine = next
          throttle.write(patch)
        }
      : noop,
    // Sends what is waiting; the store stays usable (StrictMode mounts the provider twice).
    dispose: () => throttle?.flush(),
  }
}

export function PresenceProvider({
  session,
  children,
}: {
  /** The live session of the open project; none (or one without `setPresence`) shows nothing. */
  session: CollaborationSession | undefined
  children: ReactNode
}) {
  const store = useMemo(() => (session ? createStore(session) : null), [session])
  useEffect(() => () => store?.dispose(), [store])
  return <PresenceContext.Provider value={store}>{children}</PresenceContext.Provider>
}

const subscribeNone = () => () => undefined
const getNone = () => NO_PEERS

/** The other people in the project, re-rendered when any of them changes. */
export function usePeers(): Peer[] {
  const store = useContext(PresenceContext)
  return useSyncExternalStore(store?.subscribe ?? subscribeNone, store?.peers ?? getNone, getNone)
}

/** Merge into this person's presence (throttled); a no-op without a live session. */
export function usePresenceWriter(): Write {
  return useContext(PresenceContext)?.write ?? noop
}
