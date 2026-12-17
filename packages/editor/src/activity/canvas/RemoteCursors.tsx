import { createContext, useContext, type CSSProperties } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { usePeers, type Peer } from '../../presence/PresenceProvider.js'

/**
 * Other people on the canvas (feature/20261217-live-presence.md §1): their pointers, and an
 * outline on what they have selected. A hint only: it never changes React Flow's own
 * selection and never locks anything.
 */

/** The people on this activity, by the flow id of each node and edge they have selected. */
export interface RemoteSelections {
  nodes: ReadonlyMap<string, Peer[]>
  edges: ReadonlyMap<string, Peer[]>
}

const NONE: RemoteSelections = { nodes: new Map(), edges: new Map() }

export const RemoteSelectionContext = createContext<RemoteSelections>(NONE)

/** Peers on `activityId`: who has selected each node and edge. Unknown ids simply match nothing. */
export function remoteSelections(peers: Peer[], activityId: string): RemoteSelections {
  const nodes = new Map<string, Peer[]>()
  const edges = new Map<string, Peer[]>()
  const add = (map: Map<string, Peer[]>, id: string, peer: Peer) => {
    const list = map.get(id)
    if (!list) map.set(id, [peer])
    else if (!list.includes(peer)) list.push(peer)
  }
  for (const peer of peers) {
    const presence = peer.presence
    if (presence?.activityId !== activityId || !presence.selection) continue
    for (const id of presence.selection.nodeIds) add(nodes, id, peer)
    for (const id of presence.selection.edgeIds) add(edges, id, peer)
  }
  return nodes.size || edges.size ? { nodes, edges } : NONE
}

/** The people who have this node (or edge) selected, on the activity open here. */
export function useRemoteSelectors(id: string, kind: 'node' | 'edge' = 'node'): Peer[] {
  const selections = useContext(RemoteSelectionContext)
  return (kind === 'node' ? selections.nodes : selections.edges).get(id) ?? []
}

/** `Ana`, or `Ana +2` when several people have it selected. */
export function selectorsLabel(peers: Peer[]): string {
  const [first] = peers
  if (!first) return ''
  return peers.length > 1 ? `${first.displayName} +${peers.length - 1}` : first.displayName
}

const tagStyle = (colour: string): CSSProperties => ({ background: colour })

/** The outline and name tag drawn over a node selected by someone else. */
export function RemoteSelectionMark({ id }: { id: string }) {
  const peers = useRemoteSelectors(id)
  const first = peers[0]
  if (!first) return null
  const names = peers.map((p) => p.displayName).join(', ')
  return (
    <span
      className="tricc-remote-selection"
      data-testid={`remote-selection-${id}`}
      data-peer={first.id}
      style={{ borderColor: first.colour }}
      title={`Selected by ${names}`}
      aria-hidden="true"
    >
      <span className="tricc-remote-tag" style={tagStyle(first.colour)}>
        {selectorsLabel(peers)}
      </span>
    </span>
  )
}

/** One arrow and name per person on this activity whose pointer is on the canvas. */
export function RemoteCursors({ activityId }: { activityId: string }) {
  const peers = usePeers().filter(
    (p) => p.presence?.activityId === activityId && p.presence.pointer,
  )
  if (peers.length === 0) return null
  return (
    <ViewportPortal>
      {peers.map((peer, index) => {
        const { x, y } = peer.presence!.pointer!
        return (
          <div
            // One entry per client: the same person can be here twice (two tabs).
            key={`${peer.id}-${index}`}
            className="tricc-remote-cursor"
            data-testid={`remote-cursor-${peer.id}`}
            data-x={x}
            data-y={y}
            style={{ transform: `translate(${x}px, ${y}px)`, color: peer.colour }}
            aria-hidden="true"
          >
            <svg width="16" height="20" viewBox="0 0 16 20" className="tricc-remote-cursor__arrow">
              <path
                d="M1 1 L1 16 L5 12 L8 19 L11 17.5 L8 11 L14 11 Z"
                fill="currentColor"
                stroke="white"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
            <span className="tricc-remote-tag" style={tagStyle(peer.colour)}>
              {peer.displayName}
            </span>
          </div>
        )
      })}
    </ViewportPortal>
  )
}
