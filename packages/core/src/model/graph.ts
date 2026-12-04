/**
 * Directed graphs by node id: what calls what (pages, functions). Shared by the cycle checks
 * (fix/20261204-project-rescans.md R4).
 */
export type Graph = ReadonlyMap<string, readonly string[]>

/**
 * The nodes on a cycle: those in a strongly connected component of more than one node, or with
 * an edge to themselves. One pass (Tarjan), iterative so a long chain does not exhaust the stack.
 */
export function cyclicNodes(graph: Graph): Set<string> {
  const out = new Set<string>()
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  let next = 0
  const enter = (id: string) => {
    index.set(id, next)
    low.set(id, next++)
    stack.push(id)
    onStack.add(id)
  }
  for (const root of graph.keys()) {
    if (index.has(root)) continue
    const work: { at: string; i: number }[] = [{ at: root, i: 0 }]
    enter(root)
    while (work.length > 0) {
      const frame = work[work.length - 1]!
      const targets = graph.get(frame.at) ?? []
      if (frame.i < targets.length) {
        const to = targets[frame.i++]!
        if (!index.has(to)) {
          enter(to)
          work.push({ at: to, i: 0 })
        } else if (onStack.has(to)) {
          low.set(frame.at, Math.min(low.get(frame.at)!, index.get(to)!))
        }
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.at, Math.min(low.get(parent.at)!, low.get(frame.at)!))
      if (low.get(frame.at) !== index.get(frame.at)) continue
      const component: string[] = []
      let member: string
      do {
        member = stack.pop()!
        onStack.delete(member)
        component.push(member)
      } while (member !== frame.at)
      if (component.length > 1 || targets.includes(frame.at)) for (const c of component) out.add(c)
    }
  }
  return out
}

/** The nodes from which a node of `targets` can be reached (the targets included). */
export function reaching(graph: Graph, targets: ReadonlySet<string>): Set<string> {
  const into = new Map<string, string[]>()
  for (const [from, tos] of graph) {
    for (const to of tos) {
      const list = into.get(to)
      if (list) list.push(from)
      else into.set(to, [from])
    }
  }
  const out = new Set(targets)
  const queue = [...targets]
  while (queue.length > 0) {
    for (const from of into.get(queue.pop()!) ?? []) {
      if (out.has(from)) continue
      out.add(from)
      queue.push(from)
    }
  }
  return out
}
