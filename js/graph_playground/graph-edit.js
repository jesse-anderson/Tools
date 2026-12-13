// Changes to a graph. Pure: every function returns a new state and leaves the
// old one alone, which is what makes undo a list of states.
// A state is { graph: { nodes, edges }, at: [[x, y], ...] }.

export const LIMITS = Object.freeze({ nodes: 300, edges: 1000, keys: 20, name: 40, text: 200 });

export const cleanName = (raw) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);

/** What someone typed, as a value. Nothing at all is null, which removes the property. */
export function parseValue(raw) {
    const s = String(raw).trim();
    if (s === '' || s === 'null') return null;
    if (s === 'true' || s === 'false') return s === 'true';
    const quoted = /^'(.*)'$/s.exec(s) ?? /^"(.*)"$/s.exec(s);
    if (quoted) return quoted[1].slice(0, LIMITS.text);
    if (/^-?(0|[1-9]\d*)$/.test(s) && Number.isSafeInteger(Number(s))) return Number(s);
    if (/^-?\d+\.\d+$/.test(s)) return Number.isInteger(Number(s)) ? { float: Number(s) } : Number(s);
    return s.slice(0, LIMITS.text);
}

/** The text that parseValue reads back as the same value. */
export function formatValue(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return `${v.float}.0`;
    if (typeof v !== 'string') return String(v);
    return parseValue(v) === v ? v : `'${v}'`;
}

function cleanValue(v, text) {
    if (typeof v === 'string') return v.slice(0, text);
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v) && (Number.isSafeInteger(v) || !Number.isInteger(v))) return v;
    if (v && typeof v === 'object' && Number.isSafeInteger(v.float)) return { float: v.float };
    return null;
}

export function cleanProps(raw, { keys, text } = LIMITS) {
    const out = {};
    for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(0, keys)) {
        const key = cleanName(k);
        const value = cleanValue(v, text);
        // An object key that is all digits would move to the front.
        if (key && key !== '__proto__' && value !== null) out[key] = value;
    }
    return out;
}

/** Anything from storage or a file, made into a valid state. */
export function cleanState(raw, limits = LIMITS) {
    const g = raw?.graph ?? {};
    const list = (x) => (Array.isArray(x) ? x : []);
    const nodes = list(g.nodes).slice(0, limits.nodes).map((n) => ({ label: cleanName(n?.label) || 'Node', props: cleanProps(n?.props, limits) }));
    const fits = (i) => Number.isInteger(i) && i >= 0 && i < nodes.length;
    const edges = list(g.edges).filter((e) => fits(e?.from) && fits(e?.to)).slice(0, limits.edges)
        .map((e) => ({ from: e.from, to: e.to, type: cleanName(e.type) || 'LINKS', props: cleanProps(e.props, limits) }));
    const spot = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && Math.abs(v) < 1e5);
    const at = list(raw?.at);
    return { graph: { nodes, edges }, at: at.length >= nodes.length && at.slice(0, nodes.length).every(spot) ? at.slice(0, nodes.length).map(([x, y]) => [Math.round(x), Math.round(y)]) : null };
}

const swap = (list, i, item) => list.map((x, k) => (k === i ? item : x));

export function addNode({ graph, at }, label, props, point) {
    if (graph.nodes.length >= LIMITS.nodes) return null;
    return { graph: { ...graph, nodes: [...graph.nodes, { label, props }] }, at: [...at, point] };
}

export function changeNode({ graph, at }, i, label, props) { return { graph: { ...graph, nodes: swap(graph.nodes, i, { label, props }) }, at }; }

/** Remove a node and every relationship it has. */
export function removeNode({ graph, at }, i) {
    const down = (k) => (k > i ? k - 1 : k);
    return {
        graph: {
            nodes: graph.nodes.filter((_, k) => k !== i),
            edges: graph.edges.filter((e) => e.from !== i && e.to !== i).map((e) => ({ ...e, from: down(e.from), to: down(e.to) }))
        },
        at: at.filter((_, k) => k !== i)
    };
}

export function addEdge({ graph, at }, from, to, type, props = {}) {
    if (graph.edges.length >= LIMITS.edges) return null;
    return { graph: { ...graph, edges: [...graph.edges, { from, to, type, props }] }, at };
}

export function changeEdge({ graph, at }, i, type, props) { return { graph: { ...graph, edges: swap(graph.edges, i, { ...graph.edges[i], type, props }) }, at }; }
export function turnEdge({ graph, at }, i) { const e = graph.edges[i]; return { graph: { ...graph, edges: swap(graph.edges, i, { ...e, from: e.to, to: e.from }) }, at }; }
export function removeEdge({ graph, at }, i) { return { graph: { ...graph, edges: graph.edges.filter((_, k) => k !== i) }, at }; }
