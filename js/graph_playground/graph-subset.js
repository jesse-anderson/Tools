// Which part of a large graph to draw. Pure. Queries always use all of it.

const known = new WeakMap();

function neighbors(graph) {
    if (!known.has(graph)) {
        const lists = graph.nodes.map(() => []);
        for (const { from, to } of graph.edges) if (from !== to) { lists[from].push(to); lists[to].push(from); }
        const busiest = lists.map((_, i) => i).sort((a, b) => lists[b].length - lists[a].length || a - b);
        known.set(graph, { lists, busiest });
    }
    return known.get(graph);
}

/**
 * Up to cap nodes, spreading out from focus, or from the busiest node. Pieces
 * of the graph that cannot be reached fill what is left. Returns node ids.
 */
export function pickNodes(graph, cap, focus = []) {
    const { lists, busiest } = neighbors(graph);
    const queue = [...new Set(focus)].slice(0, cap);
    const picked = new Set(queue);
    let next = 0;
    while (picked.size < Math.min(cap, graph.nodes.length)) {
        if (!queue.length) {
            while (picked.has(busiest[next])) next++;
            queue.push(busiest[next]);
            picked.add(busiest[next]);
        }
        for (const n of lists[queue.shift()]) {
            if (picked.size >= cap) break;
            if (!picked.has(n)) { picked.add(n); queue.push(n); }
        }
    }
    return [...picked];
}

/**
 * The graph among those nodes, with the ids each part had in the whole. When
 * not every relationship fits, the ones that hold the pieces together go first,
 * so that no node looks unconnected when it is not. left counts the rest.
 */
export function subgraph(graph, ids, maxEdges) {
    const at = new Map(ids.map((id, i) => [id, i]));
    const root = ids.map((_, i) => i);
    const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    const [holding, others] = [[], []];
    graph.edges.forEach((e, i) => {
        if (!at.has(e.from) || !at.has(e.to)) return;
        const [a, b] = [find(at.get(e.from)), find(at.get(e.to))];
        if (a === b) others.push(i); else { root[a] = b; holding.push(i); }
    });
    const edgeIds = [...holding, ...others.slice(0, Math.max(maxEdges - holding.length, 0))].sort((a, b) => a - b);
    return { graph: { nodes: ids.map((i) => graph.nodes[i]), edges: edgeIds.map((i) => ({ ...graph.edges[i], from: at.get(graph.edges[i].from), to: at.get(graph.edges[i].to) })) }, edgeIds, left: holding.length + others.length - edgeIds.length };
}
