// Shared formatting, numeric weight extraction, and graph scope filtering
// used by both graph-algo.js and graph-cut.js without import cycles.

export function fmtNum(v) {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'object' && 'float' in v) v = v.float;
    if (typeof v !== 'number') return String(v);
    if (Number.isInteger(v)) return String(v);
    if (Math.abs(v) > 0 && Math.abs(v) < 1e-4) return v.toExponential(2);
    return String(Number(v.toPrecision(5)));
}

/** Extract a numeric weight from a property value, or null if missing/non-numeric. */
export function numericWeight(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (v && typeof v === 'object' && typeof v.float === 'number' && Number.isFinite(v.float)) return v.float;
    return null;
}

/** Indices of relationships whose ends and type match optional label/type filters. */
export function edgesInScope(graph, { nodeLabels = [], relationshipTypes = [] } = {}) {
    const labelSet = nodeLabels.length ? new Set(nodeLabels) : null;
    const typeSet = relationshipTypes.length ? new Set(relationshipTypes) : null;
    const out = [];
    graph.edges.forEach((e, i) => {
        if (typeSet && !typeSet.has(e.type)) return;
        if (labelSet && (!labelSet.has(graph.nodes[e.from]?.label) || !labelSet.has(graph.nodes[e.to]?.label))) return;
        out.push(i);
    });
    return out;
}
